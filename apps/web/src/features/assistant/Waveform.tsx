import { motion, useSpring, useTransform, type MotionValue } from "motion/react";

const WEIGHTS = [0.35, 0.55, 0.8, 1, 0.85, 1, 0.8, 0.55, 0.35];
const MIN_H = 4;
const MAX_H = 22;

function LiveBar({ level, weight }: { level: MotionValue<number>; weight: number }) {
  const target = useTransform(level, (l) => MIN_H + l * (MAX_H - MIN_H) * weight);
  const height = useSpring(target, { stiffness: 600, damping: 30, mass: 0.4 });
  return <motion.span className="w-[3px] rounded-full bg-[var(--text-primary)]" style={{ height }} />;
}

/** Bars that follow the mic level while listening, and ripple gently while thinking. */
export function Waveform({ level, mode }: { level: MotionValue<number>; mode: "live" | "thinking" }) {
  return (
    <span className="flex items-center gap-[3px] h-6" aria-hidden="true">
      {WEIGHTS.map((w, i) =>
        mode === "live" ? (
          <LiveBar key={i} level={level} weight={w} />
        ) : (
          <motion.span
            key={i}
            className="w-[3px] rounded-full bg-[var(--text-tertiary)]"
            initial={{ height: MIN_H }}
            animate={{ height: [MIN_H, MIN_H + 10 * w, MIN_H] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut", delay: i * 0.07 }}
          />
        )
      )}
    </span>
  );
}
