import { AnimatePresence, motion } from "motion/react";
import { Fingerprint } from "./ui/Icon";

export type PasskeyPhase = "idle" | "waiting" | "done";

/**
 * The passkey mark: a fingerprint in an accent tile. While the system prompt
 * is up, soft rings ripple out from it; on success the fingerprint gives way
 * to a check mark that draws itself.
 */
export function PasskeyMark({ phase, size = 64 }: { phase: PasskeyPhase; size?: number }) {
  const radius = Math.round(size * 0.3);
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }} aria-hidden="true">
      <AnimatePresence>
        {phase === "waiting" &&
          [0, 1].map((i) => (
            <motion.span
              key={i}
              className="absolute inset-0 border-2 border-[var(--accent-primary)]"
              style={{ borderRadius: radius }}
              initial={{ scale: 1, opacity: 0.5 }}
              animate={{ scale: 1.55, opacity: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
              transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut", delay: i * 0.8 }}
            />
          ))}
      </AnimatePresence>
      <motion.div
        className="absolute inset-0 flex items-center justify-center bg-[var(--accent-soft)] text-[var(--accent-primary)]"
        style={{ borderRadius: radius }}
        animate={{ scale: phase === "done" ? [1, 1.08, 1] : phase === "waiting" ? 0.96 : 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 22 }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {phase === "done" ? (
            <motion.svg
              key="check"
              width={size * 0.46}
              height={size * 0.46}
              viewBox="0 0 24 24"
              fill="none"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: "spring", stiffness: 500, damping: 26 }}
            >
              <motion.path
                d="M5 12.5l4.5 4.5L19 7.5"
                stroke="currentColor"
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.35, ease: [0.65, 0, 0.35, 1], delay: 0.05 }}
              />
            </motion.svg>
          ) : (
            <motion.span
              key="print"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
            >
              <Fingerprint style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={1.5} />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
