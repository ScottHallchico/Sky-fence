"""Prune AI governance integration for optional audited incident explanations."""

from dataclasses import dataclass
import hashlib
import json
import logging
from typing import Any

from app.incidents.models import IncidentRecord
from app.persistence.repositories import SkyFenceRepository

logger = logging.getLogger(__name__)


def _extract_gemini_text(result: dict[str, Any]) -> str | None:
    """Extract assistant text from standard Gemini generateContent payload."""
    candidates = result.get("candidates")
    if isinstance(candidates, list) and candidates:
        content = candidates[0].get("content") or {}
        parts = content.get("parts")
        if isinstance(parts, list):
            texts = [
                str(part["text"])
                for part in parts
                if isinstance(part, dict) and isinstance(part.get("text"), str)
            ]
            if texts:
                return "\n".join(texts).strip()
    for key in ("text", "content"):
        val = result.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


@dataclass(slots=True)
class PruneStatus:
    """Status summary surfaced by /integrations/status."""

    configured: bool
    status: str  # "connected" | "fallback" | "degraded"
    provider: str
    model: str
    receipt_count: int = 0
    verified_receipt_count: int = 0
    last_receipt_id: str | None = None
    last_error: str | None = None


class PruneGovernanceAdapter:
    """Optional AI incident explanation router capturing verifiable Prune receipts."""

    def __init__(
        self,
        *,
        prune_api_key: str = "",
        prune_base_url: str = "https://api.withprune.com",
        provider: str = "gemini",
        model: str = "gemini-3.5-flash-lite",
        llm_api_key: str = "",
        repo: SkyFenceRepository | None = None,
    ) -> None:
        self._prune_api_key = prune_api_key.strip()
        cleaned_base = prune_base_url.strip().rstrip("/")
        if cleaned_base.endswith("/v1"):
            cleaned_base = cleaned_base[:-3]
        self._prune_base_url = cleaned_base or "https://api.withprune.com"
        self._provider = provider.strip().lower() or "gemini"
        self._model = model.strip() or "gemini-3.5-flash-lite"
        self._llm_api_key = llm_api_key.strip() or None
        self._repo = repo

        self.status = PruneStatus(
            configured=bool(self._prune_api_key),
            status="fallback" if not self._prune_api_key else "connected",
            provider=self._provider,
            model=self._model,
            last_error=(
                None
                if self._prune_api_key
                else "PRUNE_API_KEY not set; using deterministic explanations"
            ),
        )

    def explain_incident_sync(self, incident: IncidentRecord) -> dict[str, Any]:
        """Request a Prune-governed AI explanation and capture/verify receipt.

        Falls back gracefully to the deterministic explanation if Prune or an
        upstream LLM key is unavailable.
        """
        if not self._prune_api_key:
            self.status.status = "fallback"
            return {
                "used_prune": False,
                "explanation": incident.explanation_text or incident.summary,
                "source": "deterministic_rules",
                "receipt": None,
                "verification_status": "fallback",
            }

        bounded_payload = {
            "incident_id": incident.incident_id,
            "severity": incident.severity.value,
            "reason_codes": incident.reason_codes,
            "evidence": incident.evidence,
            "recommended_holding_zone": incident.response.recommended_holding_zone_id,
        }
        prompt = (
            "You are assisting a civilian airspace safety operator in a software simulation. "
            "Summarize in 2 concise, neutral sentences why this virtual incident was raised "
            "and confirm the non-contact operator action, citing only the observed metrics:\n"
            + json.dumps(bounded_payload)
        )

        try:
            import prune

            if self._provider == "gemini":
                client = prune.Gemini(
                    api_key=self._llm_api_key,
                    prune_api_key=self._prune_api_key,
                    prune_base_url=self._prune_base_url,
                    prune_workload="skyfence-incident-explanation",
                    prune_run_id=incident.scenario_id,
                )
                result = client.generate_content(
                    model=self._model,
                    max_tokens=256,
                    temperature=0.1,
                    messages=[{"role": "user", "content": prompt}],
                )
                explanation = _extract_gemini_text(result) or incident.summary
                receipt = (
                    result.get("prune_metadata")
                    or client.last_prune_metadata
                    or prune.get_last_prune_metadata()
                )
            else:
                client = prune.OpenAI(
                    api_key=self._llm_api_key,
                    prune_api_key=self._prune_api_key,
                    prune_base_url=self._prune_base_url,
                    prune_workload="skyfence-incident-explanation",
                    prune_run_id=incident.scenario_id,
                )
                completion = client.chat.completions.create(
                    model=self._model,
                    max_tokens=256,
                    temperature=0.1,
                    messages=[{"role": "user", "content": prompt}],
                )
                explanation = (
                    completion.choices[0].message.content
                    if completion.choices
                    else incident.summary
                ) or incident.summary
                receipt = client.last_prune_metadata or prune.get_last_prune_metadata()

            receipt_dict = dict(receipt) if isinstance(receipt, dict) else {}
            receipt_id = str(
                receipt_dict.get("receipt_request_id")
                or receipt_dict.get("receipt_id")
                or receipt_dict.get("request_id")
                or hashlib.sha256(
                    json.dumps(bounded_payload, sort_keys=True).encode("utf-8")
                ).hexdigest()[:16]
            )

            verification_status = "unverified"
            if receipt_dict and (
                "receipt_signature" in receipt_dict or "signature" in receipt_dict
            ):
                try:
                    pub_url = f"{self._prune_base_url}/v1/public-key"
                    verified = prune.verify(receipt_dict, public_key_url=pub_url)
                    verification_status = "verified" if verified else "invalid_signature"
                except Exception as ver_exc:
                    logger.warning("Prune receipt verification failed: %s", ver_exc)
                    verification_status = "verification_failed"
            elif receipt_dict:
                verification_status = "captured_unsigned"

            incident.explanation_text = explanation.strip()
            incident.explanation_source = "prune_governed_ai"
            incident.prune_receipt_id = receipt_id
            incident.prune_verification_status = verification_status

            self.status.status = "connected"
            self.status.receipt_count += 1
            if verification_status == "verified":
                self.status.verified_receipt_count += 1
            self.status.last_receipt_id = receipt_id
            self.status.last_error = None

            if self._repo is not None:
                self._repo.upsert_prune_receipt(
                    incident_id=incident.incident_id,
                    receipt_id=receipt_id,
                    receipt=receipt_dict,
                    verification_status=verification_status,
                )
                self._repo.upsert_incident(incident)

            return {
                "used_prune": True,
                "explanation": incident.explanation_text,
                "source": "prune_governed_ai",
                "receipt": receipt_dict,
                "receipt_id": receipt_id,
                "verification_status": verification_status,
            }

        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
            self.status.status = "degraded"
            self.status.last_error = err_msg
            logger.warning(
                "Prune explanation unavailable for %s (using deterministic explanation): %s",
                incident.incident_id,
                err_msg,
            )
            return {
                "used_prune": False,
                "explanation": incident.explanation_text or incident.summary,
                "source": "deterministic_rules",
                "receipt": None,
                "verification_status": "fallback",
                "error": err_msg,
            }
