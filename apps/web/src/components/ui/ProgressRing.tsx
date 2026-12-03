interface ProgressRingProps {
  completed: number;
  total: number;
  size?: number;
}

/** Subtle Today progress ring (e.g., 3 / 8 done) in tabular-nums */
export function ProgressRing({ completed, total, size = 18 }: ProgressRingProps) {
  if (total <= 0) return null;
  const stroke = 2;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = Math.min(1, Math.max(0, completed / total));
  const offset = circumference * (1 - ratio);

  return (
    <div
      className="inline-flex items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]"
      title={`${completed} of ${total} completed`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={ratio === 1 ? "var(--status-success)" : "var(--accent-primary)"}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: "stroke-dashoffset 240ms var(--ease-orbit)" }}
        />
      </svg>
      <span>
        {completed} / {total}
      </span>
    </div>
  );
}
