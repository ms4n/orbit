import { useId, type ReactNode } from "react";
import { motion, useReducedMotion, type Transition } from "motion/react";
import { INDICATOR_SPRING } from "../lib/motion";

export interface DockIconProps {
  active: boolean;
  className?: string;
}

const FADE: Transition = { duration: 0.2, ease: "easeOut" };
const SWEEP = [0.22, 1, 0.36, 1] as const;
const INSTANT: Transition = { duration: 0 };

interface DockMotion {
  track: (rest: number, ...steps: [number, ...number[]]) => number | (number | null)[];
  timing: (focus: Transition, reset?: Transition) => Transition;
}

interface DockSvgProps extends DockIconProps {
  name: "board" | "lamp" | "rocket";
  children: (id: string, lit: boolean, motion: DockMotion) => ReactNode;
}

// WebKit can interpolate group opacity reliably. Each layer keeps its own
// static paint servers, even when a slide reverses partway through a fade.
function DockSvg({ name, active, className, children }: DockSvgProps) {
  const prefix = `orbit-dock-${name}-${useId()}`;
  const reduced = useReducedMotion();

  // A null first frame picks up the current pose if a slide reverses mid-flight.
  // Reduced motion gets only the final scalar, with no delays or keyframes.
  const choreography: DockMotion = {
    track: (rest, ...steps) => {
      if (!active) return rest;
      return reduced ? steps.at(-1)! : [null, ...steps];
    },
    timing: (focus, reset = INDICATOR_SPRING) => reduced ? INSTANT : active ? focus : reset,
  };

  return (
    <svg viewBox="0 0 32 32" overflow="visible" className={className} aria-hidden="true" focusable="false">
      {[false, true].map((lit) => (
        <motion.g
          key={String(lit)}
          initial={false}
          animate={{ opacity: active === lit ? 1 : 0 }}
          transition={reduced ? INSTANT : FADE}
        >
          {children(`${prefix}-${lit ? "color" : "slate"}`, lit, choreography)}
        </motion.g>
      ))}
    </svg>
  );
}

type Stops = [string, string, string];
const SLATE: Stops = ["#B8BAC4", "#90919C", "#5C5C67"];
const SILVER: Stops = ["#E4E5EB", "#C4C5CF", "#9799A6"];

interface SatinProps {
  id: string;
  colors: Stops;
  direction?: "down" | "left-down" | "right-down" | "right";
}

function Satin({ id, colors, direction = "down" }: SatinProps) {
  return (
    <linearGradient
      id={id}
      x1={direction === "left-down" ? 1 : 0}
      x2={direction.startsWith("right") ? 1 : 0}
      y2={direction === "right" ? 0 : 1}
    >
      <stop stopColor={colors[0]} />
      <stop offset=".5" stopColor={colors[1]} />
      <stop offset="1" stopColor={colors[2]} />
    </linearGradient>
  );
}

export function BoardDockIcon({ active, className }: DockIconProps) {
  return (
    <DockSvg name="board" active={active} className={className}>
      {(id, lit, { track, timing }) => (
        <>
          <defs>
            <Satin id={`${id}-face`} direction="left-down" colors={lit ? ["#54D7FF", "#2E8FFF", "#2650EB"] : SLATE} />
            <Satin id={`${id}-clip`} colors={lit ? ["#F2FCFF", "#C3E2FC", "#7CA3D6"] : SILVER} />
            <Satin id={`${id}-card`} colors={lit ? ["#D6F7FF", "#B5E8FF", "#94C7FF"] : SILVER} />
            <Satin id={`${id}-lift`} colors={lit ? ["#A0EFFF", "#5DCBFF", "#38A4FF"] : SILVER} />
            <filter id={`${id}-shadow`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation=".65" />
            </filter>
          </defs>

          <rect x="3" y="6.6" width="26" height="22.8" rx="2.6" fill={lit ? "#2347BE" : "#52535C"} />
          <rect x="3" y="6" width="26" height="22.7" rx="2.6" fill={`url(#${id}-face)`} />
          <path d="M3.4 13V8.8q0-2.4 2.4-2.4h20.4q1.7 0 2.2 1.6" fill="none" stroke="#FFF" strokeOpacity=".43" strokeWidth=".7" />
          <rect x="9.2" y="6.4" width="13.6" height="2.9" rx="1" fill="#151931" opacity=".3" />
          <path
            d="M9.4 8.4V6q0-1.4 1.4-1.4h2.6a2.6 2.6 0 0 1 5.2 0h2.6q1.4 0 1.4 1.4v2.4Z"
            fill={`url(#${id}-clip)`}
          />
          <circle cx="16" cy="4.6" r="1.1" fill="#303449" />

          <rect x="12.8" y="11.2" width="6.4" height="15" rx="1.3" fill={lit ? "#174CB0" : "#484954"} opacity=".8" />
          {[5.3, 20.9].map((x, index) => (
            <motion.g
              key={x}
              initial={false}
              animate={{ y: index === 0 ? track(0, 2.2, -0.35, 0) : track(0, -1.4, 0.65, 0) }}
              transition={timing({
                delay: index * 0.07,
                duration: 0.45,
                times: [0, 0.32, 0.73, 1],
                ease: ["easeOut", "easeInOut", "easeOut"],
              })}
            >
              <rect x={x} y="11.9" width="5.8" height="7" rx="1" fill="#151931" opacity=".26" />
              <rect x={x} y="11.2" width="5.8" height="7" rx="1" fill={`url(#${id}-card)`} />
            </motion.g>
          ))}
          <motion.g
            initial={false}
            animate={{
              x: track(0, -0.7, 0.4, 0),
              y: track(0, -2.4, -1, -1.2),
              rotate: track(-2, -8, -5, -5.5),
              scale: track(1, 1.05, 1.015, 1.02),
            }}
            transition={timing({
              delay: 0.035,
              duration: 0.5,
              times: [0, 0.38, 0.76, 1],
              ease: ["easeOut", "easeInOut", "easeOut"],
            })}
          >
            <motion.rect
              x="12.8" y="16.3" width="7.1" height="10" rx="1.2" fill="#10152F" filter={`url(#${id}-shadow)`}
              initial={false}
              animate={{ y: track(0, 1.2, 0), opacity: track(0.5, 0.32, 0.5) }}
              transition={timing({ delay: 0.035, duration: 0.5, times: [0, 0.38, 1], ease: "easeOut" }, FADE)}
            />
            <rect x="12.45" y="15.2" width="7.1" height="10" rx="1.2" fill={`url(#${id}-lift)`} />
            <path d="M12.8 18v-1.4q0-1.1 1.1-1.1h4.3" stroke="#FFF" strokeOpacity=".6" strokeWidth=".6" fill="none" />
          </motion.g>
        </>
      )}
    </DockSvg>
  );
}

export function MyWorkDockIcon({ active, className }: DockIconProps) {
  return (
    <DockSvg name="lamp" active={active} className={className}>
      {(id, lit, { track, timing }) => (
        <>
          <defs>
            <Satin id={`${id}-arm`} direction="right" colors={lit ? ["#DF761F", "#FFBE54", "#C66120"] : SLATE} />
            <Satin id={`${id}-base`} colors={lit ? ["#FFDC85", "#FFA73E", "#C45D20"] : SLATE} />
            <linearGradient id={`${id}-shade`}>
              <stop stopColor={lit ? "#EF8B28" : "#868791"} />
              <stop offset=".32" stopColor={lit ? "#FFDB78" : "#C6C7CF"} />
              <stop offset=".65" stopColor={lit ? "#FFA631" : "#90919C"} />
              <stop offset="1" stopColor={lit ? "#CB5721" : "#5C5C67"} />
            </linearGradient>
            {lit && (
              <>
                <linearGradient id={`${id}-beam`} x2="0" y2="1">
                  <stop stopColor="#FFCA56" stopOpacity=".75" />
                  <stop offset=".5" stopColor="#FFC24C" stopOpacity=".36" />
                  <stop offset="1" stopColor="#FFB42C" stopOpacity="0" />
                </linearGradient>
                <radialGradient id={`${id}-pool`}>
                  <stop stopColor="#FFCB5B" stopOpacity=".52" />
                  <stop offset="1" stopColor="#FFB42C" stopOpacity="0" />
                </radialGradient>
              </>
            )}
          </defs>

          <path d="M25 27V14Q25 9 21 6.7L17.5 4.6" stroke={`url(#${id}-arm)`} strokeWidth="2.6" fill="none" />
          <rect x="17" y="24.9" width="3" height="2.4" rx=".8" fill={`url(#${id}-base)`} />
          <path d="M14 29Q14 26 18 26H26Q30 26 30 29V29.3Q30 30.5 28.7 30.5H15.3Q14 30.5 14 29.3Z" fill={`url(#${id}-base)`} />
          <path d="M15 27.8Q15.7 26.5 18 26.5H26" fill="none" stroke="#FFF" strokeOpacity=".45" strokeWidth=".65" />

          {lit && (
            <motion.ellipse
              cx="7" cy="26.5" rx="8" ry="3" fill={`url(#${id}-pool)`}
              initial={false}
              animate={{ opacity: active ? 1 : 0, scale: active ? 1 : 0.6 }}
              transition={timing({ delay: 0.16, duration: 0.32, ease: SWEEP }, FADE)}
            />
          )}
          <motion.g
            initial={false}
            style={{ transformBox: "view-box", originX: "17.5px", originY: "5px" }}
            animate={{ rotate: track(0, 1.5, -4.5, -3.5) }}
            transition={timing({ duration: 0.46, times: [0, 0.18, 0.66, 1], ease: ["easeOut", SWEEP, "easeInOut"] })}
          >
            <g transform="translate(17.5 5) rotate(33)">
              {/* Keep the beam in shade coordinates, anchored at the rim as the head dips. */}
              {lit && (
                <motion.path
                  d="M-7.5 11.5H8L11.2 23.7 -7.9 25.4Z"
                  fill={`url(#${id}-beam)`}
                  initial={false}
                  style={{ transformBox: "view-box", originX: "0px", originY: "11.5px" }}
                  animate={{ scaleY: active ? 1 : 0, scaleX: active ? 1 : 0.76, opacity: active ? 1 : 0 }}
                  transition={timing({ delay: 0.06, duration: 0.42, ease: SWEEP }, FADE)}
                />
              )}
              <rect x="-1.5" y="-4.3" width="3" height="2.6" rx="1" fill={`url(#${id}-base)`} />
              <rect x="-3.4" y="-3.4" width="6.8" height="7" rx="1.6" fill={`url(#${id}-shade)`} />
              <path d="M-8 11.5C-8 5.8-4.6 1.7 0 1.7S8 5.8 8 11.5Z" fill={`url(#${id}-shade)`} />
              <ellipse cy="11.5" rx="8" ry="3" fill={lit ? "#D77D20" : "#686973"} />
              <ellipse cy="11.5" rx="7.25" ry="2.45" fill={lit ? "#FFDA73" : "#494A54"} />
              {lit && (
                <motion.ellipse
                  cy="11.4" rx="4.2" ry="2.3" fill="#FFF5A1"
                  initial={false}
                  animate={{ scale: track(0.65, 1.12, 1), opacity: active ? 1 : 0 }}
                  transition={timing({
                    duration: 0.28,
                    times: [0, 0.42, 1],
                    ease: "easeOut",
                    opacity: { duration: 0.1 },
                  }, FADE)}
                />
              )}
              <path d="M-3 9.8Q0 9.2 3 9.8A3 3 0 0 1-3 9.8" fill={lit ? "#FFFBE0" : "#A3A4AD"} />
            </g>
          </motion.g>
        </>
      )}
    </DockSvg>
  );
}

export function ProjectsDockIcon({ active, className }: DockIconProps) {
  return (
    <DockSvg name="rocket" active={active} className={className}>
      {(id, lit, { track, timing }) => (
        <>
          <defs>
            <linearGradient id={`${id}-hull`}>
              <stop stopColor={lit ? "#8239D3" : "#777882"} />
              <stop offset=".28" stopColor={lit ? "#DAB1FF" : "#D2D3DC"} />
              <stop offset=".55" stopColor={lit ? "#A05BF7" : "#A1A2AD"} />
              <stop offset=".9" stopColor={lit ? "#6023AC" : "#5C5C67"} />
              <stop offset="1" stopColor={lit ? "#8142CC" : "#767781"} />
            </linearGradient>
            <Satin id={`${id}-fin`} direction="right-down" colors={lit ? ["#CF9FFF", "#9149E0", "#541898"] : SLATE} />
            <Satin id={`${id}-rim`} colors={lit ? ["#FFF2FF", "#D7ADFF", "#9954DE"] : SILVER} />
            <Satin id={`${id}-glass`} colors={lit ? ["#6031AB", "#AA80FF", "#F1D5FF"] : SLATE} />
            {lit && (
              <radialGradient id={`${id}-glow`}>
                <stop stopColor="#D9A4FF" />
                <stop offset="1" stopColor="#AD53FF" stopOpacity="0" />
              </radialGradient>
            )}
          </defs>

          <motion.g
            style={{ transformBox: "view-box" }}
            initial={false}
            animate={{
              x: track(0, -0.6, 2.3, 1.4),
              y: track(0, 0.6, -2.3, -1.4),
              scale: track(1, 0.96, 1.05, 1.03),
            }}
            transition={timing({
              duration: 0.55,
              times: [0, 0.145, 0.62, 1],
              ease: ["easeInOut", SWEEP, "easeInOut"],
            })}
          >
            <g transform="translate(16 16) rotate(45)">
              {lit && (
                <motion.g
                  initial={false}
                  style={{ transformBox: "view-box", originX: "0px", originY: "12px" }}
                  animate={{
                    scaleY: track(0.2, 1.35, 0.92, 1.06, 1),
                    scaleX: track(0.5, 1.15, 0.95, 1),
                    opacity: track(0, 1, 0.85, 1),
                  }}
                  transition={timing({
                    delay: 0.055,
                    duration: 0.48,
                    ease: "easeInOut",
                    times: [0, 0.28, 0.62, 1],
                    scaleY: { duration: 0.48, times: [0, 0.28, 0.58, 0.78, 1], ease: "easeInOut" },
                  }, FADE)}
                >
                  <circle cy="15.8" r="5.5" fill={`url(#${id}-glow)`} opacity=".75" />
                  <path d="M0 12C4 12 3.1 16.4 0 20.2C-3.1 16.4-4 12 0 12" fill="#C28AFF" />
                  <path d="M0 12.7C2.2 12.7 1.8 15 0 17C-1.8 15-2.2 12.7 0 12.7" fill="#F5DFFF" />
                </motion.g>
              )}
              <path d="M-4.6 7H4.6L3.6 10.4H-3.6Z" fill={`url(#${id}-hull)`} stroke={lit ? "#54208E" : "#50515C"} strokeWidth=".65" />
              {[-1, 1].map((side) => (
                <path
                  key={side}
                  transform={`scale(${side} 1)`}
                  d="M5.5-2 9.7 2Q11 3.2 11 5V10Q11 11.6 9.8 10.7Q7.2 8 4.8 7.9Z"
                  fill={`url(#${id}-fin)`}
                  stroke="#FFF"
                  strokeOpacity=".32"
                  strokeWidth=".4"
                />
              ))}
              <path d="M0-18C-4.2-18-9.6-4.5-5.4 8.3Q0 9.5 5.4 8.3C9.6-4.5 4.2-18 0-18" fill={`url(#${id}-hull)`} />
              <path d="M-5.2-10.8Q0-10 5.2-10.8" fill="none" stroke="#301947" strokeWidth=".55" opacity=".5" />
              <circle cy="-4.2" r="3.7" fill={`url(#${id}-rim)`} stroke="#332448" strokeOpacity=".42" strokeWidth=".55" />
              <circle cy="-4.2" r="2.65" fill={`url(#${id}-glass)`} />
              <ellipse cx="-1" cy="-5" rx=".7" ry="1.1" fill="#FFF" opacity=".6" />
              <rect x="-1" y="2" width="2" height="9.3" rx="1" fill={`url(#${id}-fin)`} />
              <path d="M-.45 3V10.4" stroke="#FFF" strokeWidth=".55" strokeOpacity=".62" />
            </g>
          </motion.g>
        </>
      )}
    </DockSvg>
  );
}
