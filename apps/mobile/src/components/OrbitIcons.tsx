import React from "react";
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

interface DockIconProps {
  color: string;
  active?: boolean;
  size?: number;
}

export function BoardDockIcon({ color, active, size = 20 }: DockIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3}
        y={4}
        width={5.5}
        height={16}
        rx={1.8}
        stroke={color}
        strokeWidth={1.8}
        fill={active ? color : "none"}
        fillOpacity={active ? 0.16 : 0}
      />
      <Rect
        x={10}
        y={4}
        width={5.5}
        height={11.5}
        rx={1.8}
        stroke={color}
        strokeWidth={1.8}
        fill={active ? color : "none"}
        fillOpacity={active ? 0.16 : 0}
      />
      <Rect
        x={17}
        y={4}
        width={4}
        height={14}
        rx={1.6}
        stroke={color}
        strokeWidth={1.8}
      />
    </Svg>
  );
}

export function MyWorkDockIcon({ color, active, size = 20 }: DockIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle
        cx={12}
        cy={12}
        r={8.5}
        stroke={color}
        strokeWidth={1.8}
        fill={active ? color : "none"}
        fillOpacity={active ? 0.16 : 0}
      />
      <Path
        d="M8.5 12.2L10.9 14.6L15.8 9.4"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ProjectsDockIcon({ color, active, size = 20 }: DockIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3.5}
        y={3.5}
        width={7.2}
        height={7.2}
        rx={2}
        stroke={color}
        strokeWidth={1.8}
        fill={active ? color : "none"}
        fillOpacity={active ? 0.18 : 0}
      />
      <Rect
        x={13.3}
        y={3.5}
        width={7.2}
        height={7.2}
        rx={2}
        stroke={color}
        strokeWidth={1.8}
      />
      <Rect
        x={3.5}
        y={13.3}
        width={7.2}
        height={7.2}
        rx={2}
        stroke={color}
        strokeWidth={1.8}
      />
      <Rect
        x={13.3}
        y={13.3}
        width={7.2}
        height={7.2}
        rx={2}
        stroke={color}
        strokeWidth={1.8}
        fill={active ? color : "none"}
        fillOpacity={active ? 0.18 : 0}
      />
    </Svg>
  );
}

export function OrbitOrbSvg({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <Defs>
        <RadialGradient id="orbBase" cx="35%" cy="28%" r="72%">
          <Stop offset="0%" stopColor="#9CD8FF" />
          <Stop offset="38%" stopColor="#4F7DFF" />
          <Stop offset="72%" stopColor="#7C4DFF" />
          <Stop offset="100%" stopColor="#261855" />
        </RadialGradient>
        <RadialGradient id="orbGlow" cx="68%" cy="72%" r="55%">
          <Stop offset="0%" stopColor="#4CE0D2" stopOpacity="0.85" />
          <Stop offset="60%" stopColor="#4CE0D2" stopOpacity="0.15" />
          <Stop offset="100%" stopColor="#4CE0D2" stopOpacity="0" />
        </RadialGradient>
        <LinearGradient id="orbRim" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.7" />
          <Stop offset="55%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <Stop offset="100%" stopColor="#7DD3FC" stopOpacity="0.35" />
        </LinearGradient>
      </Defs>
      <Circle cx={32} cy={32} r={28} fill="url(#orbBase)" />
      <Circle cx={32} cy={32} r={28} fill="url(#orbGlow)" />
      <Circle cx={24} cy={22} r={10} fill="#FFFFFF" fillOpacity={0.22} />
      <Circle cx={32} cy={32} r={27.2} stroke="url(#orbRim)" strokeWidth={1.6} />
    </Svg>
  );
}
