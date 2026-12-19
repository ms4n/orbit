import React, { useEffect, useId } from "react";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import { INDICATOR_SPRING } from "../lib/motion";

export interface DockIconProps {
  active: boolean;
  size?: number;
}

type Stops = [string, string, string];
const SLATE: Stops = ["#B8BAC4", "#90919C", "#5C5C67"];
const SILVER: Stops = ["#E4E5EB", "#C4C5CF", "#9799A6"];

function Satin({
  id,
  colors,
  direction = "down",
}: {
  id: string;
  colors: Stops;
  direction?: "down" | "left-down" | "right-down" | "right";
}) {
  return (
    <LinearGradient
      id={id}
      x1={direction === "left-down" ? "1" : "0"}
      y1="0"
      x2={direction.startsWith("right") ? "1" : "0"}
      y2={direction === "right" ? "0" : "1"}
    >
      <Stop offset="0" stopColor={colors[0]} />
      <Stop offset="0.5" stopColor={colors[1]} />
      <Stop offset="1" stopColor={colors[2]} />
    </LinearGradient>
  );
}

function AnimatedIconWrap({ active, children }: { active: boolean; children: React.ReactNode }) {
  const scale = useSharedValue(active ? 1.07 : 1);
  const translateY = useSharedValue(active ? -1.5 : 0);

  useEffect(() => {
    scale.value = withSpring(active ? 1.08 : 1, INDICATOR_SPRING);
    translateY.value = withSpring(active ? -1.5 : 0, INDICATOR_SPRING);
  }, [active, scale, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
  }));

  return <Animated.View style={animStyle}>{children}</Animated.View>;
}

/** Orbit 2.0 2.5D satin clipboard icon (cyan/blue when lit, slate when idle). */
export function BoardDockIcon({ active, size = 24 }: DockIconProps) {
  const id = `board-${useId().replace(/:/g, "")}-${active ? "lit" : "idle"}`;
  const lit = active;
  return (
    <AnimatedIconWrap active={active}>
      <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
        <Defs>
          <Satin
            id={`${id}-face`}
            direction="left-down"
            colors={lit ? ["#54D7FF", "#2E8FFF", "#2650EB"] : SLATE}
          />
          <Satin
            id={`${id}-clip`}
            colors={lit ? ["#F2FCFF", "#C3E2FC", "#7CA3D6"] : SILVER}
          />
          <Satin
            id={`${id}-card`}
            colors={lit ? ["#D6F7FF", "#B5E8FF", "#94C7FF"] : SILVER}
          />
          <Satin
            id={`${id}-lift`}
            colors={lit ? ["#A0EFFF", "#5DCBFF", "#38A4FF"] : SILVER}
          />
        </Defs>

        <Rect x={3} y={6.6} width={26} height={22.8} rx={2.6} fill={lit ? "#2347BE" : "#52535C"} />
        <Rect x={3} y={6} width={26} height={22.7} rx={2.6} fill={`url(#${id}-face)`} />
        <Path
          d="M3.4 13V8.8Q3.4 6.4 5.8 6.4H26.2Q27.9 6.4 28.4 8"
          stroke="#FFFFFF"
          strokeOpacity={0.43}
          strokeWidth={0.7}
          fill="none"
        />
        <Rect x={9.2} y={6.4} width={13.6} height={2.9} rx={1} fill="#151931" opacity={0.3} />
        <Path
          d="M9.4 8.4V6Q9.4 4.6 10.8 4.6H13.4A2.6 2.6 0 0 1 18.6 4.6H21.2Q22.6 4.6 22.6 6V8.4Z"
          fill={`url(#${id}-clip)`}
        />
        <Circle cx={16} cy={4.6} r={1.1} fill="#303449" />
        <Rect
          x={12.8}
          y={11.2}
          width={6.4}
          height={15}
          rx={1.3}
          fill={lit ? "#174CB0" : "#484954"}
          opacity={0.8}
        />
        <Rect x={5.3} y={11.9} width={5.8} height={7} rx={1} fill="#151931" opacity={0.26} />
        <Rect x={5.3} y={11.2} width={5.8} height={7} rx={1} fill={`url(#${id}-card)`} />
        <Rect x={20.9} y={11.9} width={5.8} height={7} rx={1} fill="#151931" opacity={0.26} />
        <Rect x={20.9} y={11.2} width={5.8} height={7} rx={1} fill={`url(#${id}-card)`} />

        <G
          transform={
            lit ? "translate(0 -1.2) rotate(-5.5 16 20)" : "rotate(-2 16 20)"
          }
        >
          <Rect x={12.8} y={16.3} width={7.1} height={10} rx={1.2} fill="#10152F" opacity={0.45} />
          <Rect x={12.45} y={15.2} width={7.1} height={10} rx={1.2} fill={`url(#${id}-lift)`} />
          <Path
            d="M12.8 18V16.6Q12.8 15.5 13.9 15.5H18.2"
            stroke="#FFFFFF"
            strokeOpacity={0.6}
            strokeWidth={0.6}
            fill="none"
          />
        </G>
      </Svg>
    </AnimatedIconWrap>
  );
}

/** Orbit 2.0 2.5D satin amber desk lamp icon with warm light beam when active. */
export function MyWorkDockIcon({ active, size = 24 }: DockIconProps) {
  const id = `lamp-${useId().replace(/:/g, "")}-${active ? "lit" : "idle"}`;
  const lit = active;
  return (
    <AnimatedIconWrap active={active}>
      <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
        <Defs>
          <Satin
            id={`${id}-arm`}
            direction="right"
            colors={lit ? ["#DF761F", "#FFBE54", "#C66120"] : SLATE}
          />
          <Satin
            id={`${id}-base`}
            colors={lit ? ["#FFDC85", "#FFA73E", "#C45D20"] : SLATE}
          />
          <LinearGradient id={`${id}-shade`} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={lit ? "#EF8B28" : "#868791"} />
            <Stop offset="0.32" stopColor={lit ? "#FFDB78" : "#C6C7CF"} />
            <Stop offset="0.65" stopColor={lit ? "#FFA631" : "#90919C"} />
            <Stop offset="1" stopColor={lit ? "#CB5721" : "#5C5C67"} />
          </LinearGradient>
          {lit ? (
            <>
              <LinearGradient id={`${id}-beam`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#FFCA56" stopOpacity={0.72} />
                <Stop offset="0.5" stopColor="#FFC24C" stopOpacity={0.34} />
                <Stop offset="1" stopColor="#FFB42C" stopOpacity={0} />
              </LinearGradient>
              <RadialGradient id={`${id}-pool`} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#FFCB5B" stopOpacity={0.5} />
                <Stop offset="1" stopColor="#FFB42C" stopOpacity={0} />
              </RadialGradient>
            </>
          ) : null}
        </Defs>

        <Path
          d="M25 27V14Q25 9 21 6.7L17.5 4.6"
          stroke={`url(#${id}-arm)`}
          strokeWidth={2.6}
          fill="none"
        />
        <Rect x={17} y={24.9} width={3} height={2.4} rx={0.8} fill={`url(#${id}-base)`} />
        <Path
          d="M14 29Q14 26 18 26H26Q30 26 30 29V29.3Q30 30.5 28.7 30.5H15.3Q14 30.5 14 29.3Z"
          fill={`url(#${id}-base)`}
        />
        <Path
          d="M15 27.8Q15.7 26.5 18 26.5H26"
          stroke="#FFFFFF"
          strokeOpacity={0.45}
          strokeWidth={0.65}
          fill="none"
        />

        {lit ? <Ellipse cx={7} cy={26.5} rx={8} ry={3} fill={`url(#${id}-pool)`} /> : null}

        <G transform={lit ? "translate(17.5 5) rotate(29.5)" : "translate(17.5 5) rotate(33)"}>
          {lit ? (
            <Path d="M-7.5 11.5H8L11.2 23.7L-7.9 25.4Z" fill={`url(#${id}-beam)`} />
          ) : null}
          <Rect x={-1.5} y={-4.3} width={3} height={2.6} rx={1} fill={`url(#${id}-base)`} />
          <Rect x={-3.4} y={-3.4} width={6.8} height={7} rx={1.6} fill={`url(#${id}-shade)`} />
          <Path d="M-8 11.5C-8 5.8-4.6 1.7 0 1.7S8 5.8 8 11.5Z" fill={`url(#${id}-shade)`} />
          <Ellipse cx={0} cy={11.5} rx={8} ry={3} fill={lit ? "#D77D20" : "#686973"} />
          <Ellipse cx={0} cy={11.5} rx={7.25} ry={2.45} fill={lit ? "#FFDA73" : "#494A54"} />
          {lit ? <Ellipse cx={0} cy={11.4} rx={4.2} ry={2.3} fill="#FFF5A1" /> : null}
          <Path
            d="M-3 9.8Q0 9.2 3 9.8A3 3 0 0 1-3 9.8"
            fill={lit ? "#FFFBE0" : "#A3A4AD"}
          />
        </G>
      </Svg>
    </AnimatedIconWrap>
  );
}

/** Orbit 2.0 2.5D satin purple rocket icon with glowing exhaust when active. */
export function ProjectsDockIcon({ active, size = 24 }: DockIconProps) {
  const id = `rocket-${useId().replace(/:/g, "")}-${active ? "lit" : "idle"}`;
  const lit = active;
  return (
    <AnimatedIconWrap active={active}>
      <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
        <Defs>
          <LinearGradient id={`${id}-hull`} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={lit ? "#8239D3" : "#777882"} />
            <Stop offset="0.28" stopColor={lit ? "#DAB1FF" : "#D2D3DC"} />
            <Stop offset="0.55" stopColor={lit ? "#A05BF7" : "#A1A2AD"} />
            <Stop offset="0.9" stopColor={lit ? "#6023AC" : "#5C5C67"} />
            <Stop offset="1" stopColor={lit ? "#8142CC" : "#767781"} />
          </LinearGradient>
          <Satin
            id={`${id}-fin`}
            direction="right-down"
            colors={lit ? ["#CF9FFF", "#9149E0", "#541898"] : SLATE}
          />
          <Satin
            id={`${id}-rim`}
            colors={lit ? ["#FFF2FF", "#D7ADFF", "#9954DE"] : SILVER}
          />
          <Satin
            id={`${id}-glass`}
            colors={lit ? ["#6031AB", "#AA80FF", "#F1D5FF"] : SLATE}
          />
          {lit ? (
            <RadialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor="#D9A4FF" />
              <Stop offset="1" stopColor="#AD53FF" stopOpacity={0} />
            </RadialGradient>
          ) : null}
        </Defs>

        <G transform={lit ? "translate(17.2 14.8) rotate(45)" : "translate(16 16) rotate(45)"}>
          {lit ? (
            <G>
              <Circle cx={0} cy={15.8} r={5.5} fill={`url(#${id}-glow)`} opacity={0.75} />
              <Path d="M0 12C4 12 3.1 16.4 0 20.2C-3.1 16.4-4 12 0 12" fill="#C28AFF" />
              <Path d="M0 12.7C2.2 12.7 1.8 15 0 17C-1.8 15-2.2 12.7 0 12.7" fill="#F5DFFF" />
            </G>
          ) : null}
          <Path
            d="M-4.6 7H4.6L3.6 10.4H-3.6Z"
            fill={`url(#${id}-hull)`}
            stroke={lit ? "#54208E" : "#50515C"}
            strokeWidth={0.65}
          />
          <Path
            d="M5.5 -2L9.7 2Q11 3.2 11 5V10Q11 11.6 9.8 10.7Q7.2 8 4.8 7.9Z"
            fill={`url(#${id}-fin)`}
            stroke="#FFFFFF"
            strokeOpacity={0.32}
            strokeWidth={0.4}
          />
          <Path
            transform="scale(-1 1)"
            d="M5.5 -2L9.7 2Q11 3.2 11 5V10Q11 11.6 9.8 10.7Q7.2 8 4.8 7.9Z"
            fill={`url(#${id}-fin)`}
            stroke="#FFFFFF"
            strokeOpacity={0.32}
            strokeWidth={0.4}
          />
          <Path
            d="M0 -18C-4.2 -18-9.6 -4.5-5.4 8.3Q0 9.5 5.4 8.3C9.6 -4.5 4.2 -18 0 -18"
            fill={`url(#${id}-hull)`}
          />
          <Path
            d="M-5.2 -10.8Q0 -10 5.2 -10.8"
            stroke="#301947"
            strokeWidth={0.55}
            opacity={0.5}
            fill="none"
          />
          <Circle
            cx={0}
            cy={-4.2}
            r={3.7}
            fill={`url(#${id}-rim)`}
            stroke="#332448"
            strokeOpacity={0.42}
            strokeWidth={0.55}
          />
          <Circle cx={0} cy={-4.2} r={2.65} fill={`url(#${id}-glass)`} />
          <Ellipse cx={-1} cy={-5} rx={0.7} ry={1.1} fill="#FFFFFF" opacity={0.6} />
          <Rect x={-1} y={2} width={2} height={9.3} rx={1} fill={`url(#${id}-fin)`} />
          <Path
            d="M-0.45 3V10.4"
            stroke="#FFFFFF"
            strokeWidth={0.55}
            strokeOpacity={0.62}
            fill="none"
          />
        </G>
      </Svg>
    </AnimatedIconWrap>
  );
}

export function OrbitOrbSvg({ size = 34 }: { size?: number }) {
  const id = `orb-${useId().replace(/:/g, "")}`;
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <Defs>
        <RadialGradient id={`${id}-base`} cx="35%" cy="28%" r="72%">
          <Stop offset="0%" stopColor="#9CD8FF" />
          <Stop offset="38%" stopColor="#4F7DFF" />
          <Stop offset="72%" stopColor="#7C4DFF" />
          <Stop offset="100%" stopColor="#261855" />
        </RadialGradient>
        <RadialGradient id={`${id}-glow`} cx="68%" cy="72%" r="55%">
          <Stop offset="0%" stopColor="#4CE0D2" stopOpacity={0.85} />
          <Stop offset="60%" stopColor="#4CE0D2" stopOpacity={0.15} />
          <Stop offset="100%" stopColor="#4CE0D2" stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.75} />
          <Stop offset="55%" stopColor="#FFFFFF" stopOpacity={0.08} />
          <Stop offset="100%" stopColor="#7DD3FC" stopOpacity={0.35} />
        </LinearGradient>
      </Defs>
      <Circle cx={32} cy={32} r={28} fill={`url(#${id}-base)`} />
      <Circle cx={32} cy={32} r={28} fill={`url(#${id}-glow)`} />
      <Circle cx={24} cy={22} r={10} fill="#FFFFFF" fillOpacity={0.24} />
      <Circle cx={32} cy={32} r={27.2} stroke={`url(#${id}-rim)`} strokeWidth={1.6} />
    </Svg>
  );
}
