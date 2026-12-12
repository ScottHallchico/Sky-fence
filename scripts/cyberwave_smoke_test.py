"""Phase 0 cost-safe preflight smoke test for Cyberwave integration.

Strictly selects ``playground`` mode (never MuJoCo / Isaac billable backends),
verifies authentication, resolves ``dji/mini-4-pro``, instantiates or reuses a
twin, tests pose update, and creates/acknowledges/resolves a simulation alert.
"""

import os
import sys


def main() -> int:
    api_key = os.environ.get("CYBERWAVE_API_KEY", "").strip()
    if not api_key:
        print("FAIL: CYBERWAVE_API_KEY is not set", file=sys.stderr)
        return 1

    mode = os.environ.get("CYBERWAVE_MODE", "playground").strip().lower()
    if mode != "playground":
        print(
            f"ABORT: Cost guard blocked mode={mode!r}. Only 'playground' is allowed.",
            file=sys.stderr,
        )
        return 2

    from cyberwave import Cyberwave
    from cyberwave.twin import create_twin

    asset_key = os.environ.get("CYBERWAVE_ASSET_KEY", "dji/mini-4-pro")
    env_id = os.environ.get("CYBERWAVE_ENVIRONMENT_ID") or None

    print(f"[1/6] Initializing Cyberwave client (mode={mode})...")
    cw = Cyberwave(api_key=api_key, environment_id=env_id)
    cw.affect("playground")

    print(f"[2/6] Resolving public asset '{asset_key}' before workspace binding...")
    asset = cw.assets.get_by_registry_id(asset_key)
    if asset is None:
        print(f"FAIL: Asset '{asset_key}' not found", file=sys.stderr)
        return 3
    print(f"      Asset UUID={asset.uuid} name={getattr(asset, 'name', '?')}")

    if not env_id:
        env_id, created = cw.get_or_create_quickstart_environment()
        print(f"      Environment UUID={env_id} (created={created})")

    print("[3/6] Getting or creating twin 'skyfence-rogue-01'...")
    twin = None
    for existing in cw.twins.list(environment_id=env_id):
        if existing.asset_uuid == asset.uuid and existing.name == "skyfence-rogue-01":
            twin = create_twin(cw, existing, registry_id=asset_key)
            break
    if twin is None:
        twin_data = cw.twins.create(
            asset_id=asset.uuid,
            environment_id=env_id,
            name="skyfence-rogue-01",
        )
        twin = create_twin(cw, twin_data, registry_id=asset_key)
    print(f"      Twin UUID={twin.uuid} class={type(twin).__name__} env={twin.environment_id}")

    print("[4/6] Updating pose via REST edit_position/edit_rotation & MQTT pose.set...")
    twin.edit_position(x=-75.0, y=-130.0, z=25.0)
    twin.edit_rotation(roll=0.0, pitch=0.0, yaw=0.0)
    try:
        twin.pose.set([-75.0, -130.0, 25.0, 0.0, 0.0, 0.0], version="v0", source_type="simulation")
        print("      MQTT pose.set v0 succeeded")
    except Exception as exc:
        print(f"      MQTT pose.set warning (REST edit succeeded): {exc}")

    print("[5/6] Creating and resolving simulation alert...")
    alert = twin.alerts.create(
        name="SkyFence Preflight Check",
        description="Automated Phase 0 verification alert (non-contact simulation).",
        alert_type="preflight_check",
        severity="info",
        source_type="simulation",
        category="technical",
        metadata={"smoke_test": True},
        force=True,
    )
    print(f"      Created alert UUID={alert.uuid} status={alert.status}")

    fetched = twin.alerts.get(alert.uuid)
    print(f"      Read back alert status={fetched.status}")
    fetched.acknowledge()
    fetched.resolve()
    fetched.refresh()
    print(f"      Resolved alert status={fetched.status}")

    print("[6/6] Disconnecting cleanly...")
    cw.disconnect()
    print("PASS: Cyberwave Phase 0 preflight completed without billable simulation.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
