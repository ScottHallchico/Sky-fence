interface StatusBadgeProps {
  tone: "emerald" | "amber" | "rose" | "sky" | "slate";
  label: string;
  sublabel?: string;
  pulse?: boolean;
}

export function StatusBadge({
  tone,
  label,
  sublabel,
  pulse = false,
}: StatusBadgeProps) {
  return (
    <span className={`status-badge status-badge--${tone}`}>
      <span
        className={`status-badge__dot ${pulse ? "status-badge__dot--pulse" : ""}`}
      />
      <span className="status-badge__label">{label}</span>
      {sublabel ? (
        <span className="status-badge__sublabel">{sublabel}</span>
      ) : null}
    </span>
  );
}
