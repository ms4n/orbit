import React from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { HUGEICONS, type IconName } from "./hugeicons";

export type { IconName } from "./hugeicons";

export interface IconProps {
  name: IconName;
  /** Web sizes: sm 14, md 16, lg 18. */
  size?: number;
  color: string;
  /** Orbit draws every icon at 1.75 unless a control says otherwise. */
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
}

/** Hugeicons stroke icon, the same set and weights the web app renders. */
export function Icon({ name, size = 16, color, strokeWidth = 1.75, style }: IconProps) {
  const nodes = HUGEICONS[name];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={style}>
      {nodes.map(([tag, attrs], i) =>
        tag === "circle" ? (
          <Circle
            key={i}
            cx={attrs.cx}
            cy={attrs.cy}
            r={attrs.r}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <Path
            key={i}
            d={String(attrs.d)}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )
      )}
    </Svg>
  );
}

interface GlyphProps {
  size?: number;
  color: string;
}

/** View switcher glyphs from web `ui/ViewIcons.tsx` (shared rounded frame). */
function Frame({ size = 18, color, children }: GlyphProps & { children: React.ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4} width={18} height={16} rx={4} stroke={color} strokeWidth={1.6} />
      {children}
    </Svg>
  );
}

export function ListGlyph(props: GlyphProps) {
  return (
    <Frame {...props}>
      <Path d="M3 9.33H21M3 14.67H21" stroke={props.color} strokeWidth={1.6} />
    </Frame>
  );
}

export function BoardGlyph(props: GlyphProps) {
  return (
    <Frame {...props}>
      <Path d="M9 4V20M15 4V20" stroke={props.color} strokeWidth={1.6} />
    </Frame>
  );
}

export function CalendarGlyph(props: GlyphProps) {
  return (
    <Frame {...props}>
      <Path d="M3 9H21" stroke={props.color} strokeWidth={1.6} />
      <Path
        d="M7.5 13h.01M12 13h.01M16.5 13h.01M7.5 16.5h.01M12 16.5h.01"
        stroke={props.color}
        strokeWidth={2.4}
        strokeLinecap="round"
      />
    </Frame>
  );
}

/** Tick used inside checkboxes (12 viewBox path from web `ui/Checkbox`). */
export function CheckGlyph({ size = 12, color }: GlyphProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" fill="none">
      <Path
        d="M2.5 6.2L5 8.7L9.5 3.5"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
