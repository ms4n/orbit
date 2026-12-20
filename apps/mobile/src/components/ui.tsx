/**
 * Orbit mobile UI kit. Every primitive here is a direct port of the matching
 * web component or CSS class in apps/web (o2-header-row, o2-icon-btn, o2-btn,
 * o2-chip, o2-row, Badge, Checkbox, ProgressRing, Segmented, Switch,
 * BottomSheet, Popover), sized for phones exactly as the mobile PWA sizes them.
 */
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useAuth } from "../lib/auth";
import { haptics } from "../lib/haptics";
import { SHEET_SPRING } from "../lib/motion";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE, priorityColor, themedColor, tint, type OrbitTheme } from "../theme/tokens";
import { CheckGlyph, Icon, type IconName } from "./icons/Icon";

/* ------------------------------------------------------------------ */
/* Avatar + account button                                              */
/* ------------------------------------------------------------------ */

export function initialsOf(name?: string | null, email?: string | null): string {
  const source = (name || email || "O").trim();
  const parts = source.split(/[\s._@-]+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? "O") + (name && parts[1] ? parts[1][0] : "");
  return letters.toUpperCase();
}

interface AvatarProps {
  name?: string | null;
  email?: string | null;
  picture?: string | null;
  size?: number;
}

/** Orbit-green gradient initials circle; shows the Google photo once it loads. */
export function Avatar({ name, email, picture, size = 36 }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showPhoto = Boolean(picture) && !failed;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden" }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="orbitAvatar" x1="0.3" y1="0" x2="0.7" y2="1">
            <Stop offset="0" stopColor="#A8D65A" />
            <Stop offset="1" stopColor="#6FAE2A" />
          </LinearGradient>
        </Defs>
        <Rect width={size} height={size} fill="url(#orbitAvatar)" />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Text style={{ color: "#FFFFFF", fontWeight: "600", fontSize: size * 0.4 }}>
          {initialsOf(name, email)}
        </Text>
      </View>
      {showPhoto ? (
        <Image
          source={{ uri: picture! }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          onError={() => setFailed(true)}
        />
      ) : null}
    </View>
  );
}

/** Header avatar: opens the navigation drawer, like web `AccountMenuButton`. */
export function AccountMenuButton() {
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { setDrawerOpen } = useWorkspace();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open menu"
      onPress={() => {
        haptics.light();
        setDrawerOpen(true);
      }}
      style={({ pressed }) => [
        styles.accountBtn,
        pressed && { backgroundColor: theme.bgActive },
      ]}
    >
      <Avatar name={user?.name} email={user?.email} picture={user?.picture} size={36} />
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Header                                                               */
/* ------------------------------------------------------------------ */

interface MobileHeaderProps {
  title?: string;
  /** Muted count beside the title. */
  count?: number | string | null;
  /** Replaces the plain title (team switcher, project dot + name). */
  titleNode?: React.ReactNode;
  right?: React.ReactNode;
  /** Rows under the 48px header row (filter chips, search field, category bar). */
  below?: React.ReactNode;
  /** Pushed screens show a back chevron in the avatar slot. */
  onBack?: () => void;
}

/** The single 48px header row shared by every Orbit view (`.o2-header-row`). */
export function MobileHeader({ title, count, titleNode, right, below, onBack }: MobileHeaderProps) {
  const { theme } = useOrbitTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: Math.max(insets.top + 6, 8),
        paddingHorizontal: 16,
        paddingBottom: 6,
        backgroundColor: theme.bgSurface,
      }}
    >
      <View style={styles.headerRow}>
        {onBack ? (
          <View style={styles.backSlot}>
            <IconButton icon="ChevronLeft" label="Back" onPress={onBack} iconSize={20} />
          </View>
        ) : (
          <AccountMenuButton />
        )}
        <View style={[styles.headerTitleWrap, titleNode ? styles.headerTitleCenter : null]}>
          {titleNode ?? (
            <Text numberOfLines={1} style={[TYPE.headerTitle, styles.shrink, { color: theme.textPrimary }]}>
              {title}
            </Text>
          )}
          {count !== null && count !== undefined ? (
            <Text style={[TYPE.headerCount, styles.tabular, { color: theme.textTertiary }]}>
              {count}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
      {below}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Buttons                                                              */
/* ------------------------------------------------------------------ */

interface IconButtonProps {
  icon: IconName;
  label: string;
  onPress?: () => void;
  active?: boolean;
  badge?: number;
  /** 36 is `.o2-icon-btn`; 40 round is the sheet "touch" button. */
  size?: number;
  round?: boolean;
  iconSize?: number;
  color?: string;
  disabled?: boolean;
  children?: React.ReactNode;
}

export type ViewRef = React.ComponentRef<typeof View>;

export const IconButton = React.forwardRef<ViewRef, IconButtonProps>(function IconButton(
  { icon, label, onPress, active, badge, size = 36, round, iconSize = 18, color, disabled, children },
  ref
) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={size < 44 ? (44 - size) / 2 : 0}
      onPress={onPress}
      style={({ pressed }) => [
        styles.center,
        {
          width: size,
          height: size,
          borderRadius: round ? size / 2 : 8,
          backgroundColor: pressed || active ? theme.bgActive : "transparent",
          opacity: disabled ? 0.4 : 1,
        },
      ]}
    >
      {children ?? (
        <Icon
          name={icon}
          size={iconSize}
          color={color ?? (active ? theme.textPrimary : theme.textSecondary)}
        />
      )}
      {badge ? (
        <View style={[styles.badgeDot, { backgroundColor: theme.focusRing }]}>
          <Text style={styles.badgeDotText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

/** The white square "+" at the right of a header (`.o2-btn-primary` on phones). */
export function PrimaryIconButton({
  icon = "Plus",
  label,
  onPress,
}: {
  icon?: IconName;
  label: string;
  onPress: () => void;
}) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={() => {
        haptics.light();
        onPress();
      }}
      style={({ pressed }) => [
        styles.center,
        styles.primarySquare,
        { backgroundColor: theme.textPrimary, opacity: pressed ? 0.82 : 1 },
      ]}
    >
      <Icon name={icon} size={16} color={theme.bgCanvas} strokeWidth={2} />
    </Pressable>
  );
}

interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: "primary" | "subtle" | "ghost" | "danger";
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/** `.o2-btn`: 36 tall, radius 8, 13px semibold. */
export function Button({
  label,
  onPress,
  variant = "subtle",
  icon,
  disabled,
  loading,
  full,
  height = 36,
  style,
}: ButtonProps) {
  const { theme } = useOrbitTheme();
  const fg =
    variant === "primary"
      ? theme.bgCanvas
      : variant === "danger"
        ? theme.p1Urgent
        : variant === "ghost"
          ? theme.textSecondary
          : theme.textPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        {
          height,
          alignSelf: full ? "stretch" : "auto",
          backgroundColor:
            variant === "primary"
              ? theme.textPrimary
              : variant === "ghost"
                ? pressed
                  ? theme.bgActive
                  : "transparent"
                : pressed
                  ? theme.bgActive
                  : theme.bgHover,
          borderColor: variant === "subtle" || variant === "danger" ? theme.borderHairline : "transparent",
          opacity: disabled ? 0.4 : pressed && variant === "primary" ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : icon ? (
        <Icon name={icon} size={15} color={fg} />
      ) : null}
      <Text style={[styles.btnText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Chips, badges, dots                                                  */
/* ------------------------------------------------------------------ */

interface ChipProps {
  label: string;
  on?: boolean;
  onPress?: () => void;
  left?: React.ReactNode;
  right?: React.ReactNode;
  count?: number;
  height?: number;
}

/** `.o2-chip`: 28 tall pill; checked = active fill, primary text, semibold. */
export function Chip({ label, on, onPress, left, right, count, height = 28 }: ChipProps) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(on) }}
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8 }}
      style={[
        styles.chip,
        {
          height,
          backgroundColor: on ? theme.bgActive : theme.bgSurface,
          borderColor: on ? "transparent" : theme.borderHairline,
        },
      ]}
    >
      {left}
      <Text
        numberOfLines={1}
        style={[
          styles.chipText,
          { color: on ? theme.textPrimary : theme.textSecondary, fontWeight: on ? "600" : "500" },
        ]}
      >
        {label}
      </Text>
      {count !== undefined ? (
        <Text style={[styles.chipText, styles.tabular, { color: theme.textTertiary }]}>{count}</Text>
      ) : null}
      {right}
    </Pressable>
  );
}

export type BadgeTone = "neutral" | "urgent" | "high" | "waiting" | "success" | "accent";

export function badgeColors(tone: BadgeTone, theme: OrbitTheme): { fg: string; bg: string } {
  switch (tone) {
    case "urgent":
      return { fg: theme.p1Urgent, bg: tint(theme.p1Urgent, 0.1) };
    case "high":
      return { fg: theme.p2High, bg: tint(theme.p2High, 0.12) };
    case "waiting":
      return { fg: theme.statusWaiting, bg: tint(theme.statusWaiting, 0.12) };
    case "success":
      return { fg: theme.statusSuccess, bg: tint(theme.statusSuccess, 0.12) };
    case "accent":
      return { fg: theme.accentPrimary, bg: theme.accentSoft };
    default:
      return { fg: theme.textSecondary, bg: theme.bgHover };
  }
}

/** Web `Badge`: 11/14 medium in a tinted pill. */
export function Badge({
  label,
  tone = "neutral",
  left,
  radius = 999,
}: {
  label: string;
  tone?: BadgeTone;
  left?: React.ReactNode;
  radius?: number;
}) {
  const { theme } = useOrbitTheme();
  const c = badgeColors(tone, theme);
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderRadius: radius }]}>
      {left}
      <Text numberOfLines={1} style={[styles.badgeText, { color: c.fg }]}>
        {label}
      </Text>
    </View>
  );
}

/** Public = green globe, private = red crossed globe. */
export function VisibilityIcon({ isPublic, size = 14 }: { isPublic: boolean; size?: number }) {
  const { theme } = useOrbitTheme();
  return (
    <Icon
      name={isPublic ? "Globe" : "GlobeOff"}
      size={size}
      color={isPublic ? theme.statusSuccess : theme.p1Urgent}
    />
  );
}

/** Filled dot in the team colour, or a tertiary ring when the team has none. */
export function TeamDot({ color, size = 8 }: { color?: string | null; size?: number }) {
  const { theme } = useOrbitTheme();
  return color ? (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: themedColor(color, theme),
      }}
    />
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderColor: theme.textTertiary,
      }}
    />
  );
}

export function ProjectDot({ color, size = 8 }: { color?: string | null; size?: number }) {
  const { theme } = useOrbitTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: themedColor(color, theme),
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Checkbox, progress ring, segmented, switch                           */
/* ------------------------------------------------------------------ */

interface CheckboxProps {
  checked: boolean;
  priority?: number | null;
  onPress?: () => void;
  dashed?: boolean;
  size?: number;
  label?: string;
}

/** Web `Checkbox` on phones: 20px box, radius 6, 1.5 border in the priority colour. */
export function Checkbox({ checked, priority, onPress, dashed, size = 20, label }: CheckboxProps) {
  const { theme } = useOrbitTheme();
  const border =
    priority === 1 || priority === 2 || priority === 3
      ? priorityColor(priority, theme)
      : theme.borderStrong;
  const box = (
    <View
      style={[
        styles.center,
        {
          width: size,
          height: size,
          borderRadius: size <= 16 ? 5 : 6,
          borderWidth: 1.5,
          borderStyle: dashed ? "dashed" : "solid",
          borderColor: checked ? theme.statusSuccess : border,
          backgroundColor: checked ? theme.statusSuccess : "transparent",
        },
      ]}
    >
      {checked ? <CheckGlyph size={size * 0.6} color="#FFFFFF" /> : null}
    </View>
  );
  if (!onPress) return box;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label ?? "Complete"}
      accessibilityState={{ checked }}
      hitSlop={12}
      onPress={onPress}
    >
      {box}
    </Pressable>
  );
}

/** Web `ProgressRing`: 18px ring + "done / total". */
export function ProgressRing({ completed, total }: { completed: number; total: number }) {
  const { theme } = useOrbitTheme();
  const size = 18;
  const stroke = 2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? Math.min(1, completed / total) : 0;
  const done = total > 0 && completed >= total;
  return (
    <View style={styles.ring}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={theme.borderStrong} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={done ? theme.statusSuccess : theme.accentPrimary}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - pct)}
          fill="none"
        />
      </Svg>
      <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
        {completed} / {total}
      </Text>
    </View>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label?: string;
  node?: (active: boolean) => React.ReactNode;
  count?: number;
  a11y?: string;
}

/** Compact pill segmented control (Notes | Comments, list | board | calendar). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  segmentWidth,
  height = 28,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  segmentWidth?: number;
  height?: number;
}) {
  const { theme } = useOrbitTheme();
  return (
    <View style={[styles.segWrap, { backgroundColor: theme.bgHover, borderColor: theme.borderHairline }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityLabel={o.a11y ?? o.label}
            accessibilityState={{ selected: on }}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => {
              if (!on) haptics.select();
              onChange(o.value);
            }}
            style={[
              styles.seg,
              {
                height,
                width: segmentWidth,
                paddingHorizontal: segmentWidth ? 0 : 12,
                backgroundColor: on ? theme.tabActive : "transparent",
                borderColor: on ? theme.tabActiveBorder : "transparent",
              },
            ]}
          >
            {o.node ? (
              o.node(on)
            ) : (
              <Text style={[styles.segText, { color: on ? theme.textPrimary : theme.textTertiary }]}>
                {o.label}
              </Text>
            )}
            {o.count ? (
              <Text
                style={[
                  styles.segText,
                  styles.tabular,
                  { color: on ? theme.textPrimary : theme.textTertiary, opacity: 0.6 },
                ]}
              >
                {o.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Web `Switch`: 34x20 track, 16px white knob, focus-ring blue when on. */
export function OrbitSwitch({
  value,
  onChange,
  disabled,
  label,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  const { theme } = useOrbitTheme();
  const x = useSharedValue(value ? 14 : 0);
  useEffect(() => {
    x.value = withTiming(value ? 14 : 0, { duration: 140 });
  }, [value, x]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={12}
      onPress={() => {
        haptics.light();
        onChange(!value);
      }}
      style={[
        styles.switchTrack,
        { backgroundColor: value ? theme.focusRing : theme.borderStrong, opacity: disabled ? 0.4 : 1 },
      ]}
    >
      <Animated.View style={[styles.switchKnob, knob]} />
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Rows                                                                 */
/* ------------------------------------------------------------------ */

interface MenuRowProps {
  label: string;
  hint?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  count?: number | string;
  checked?: boolean;
  current?: boolean;
  danger?: boolean;
  quiet?: boolean;
  onPress?: () => void;
  minHeight?: number;
}

/** `.o2-row`: 44 tall menu row used by sheets, pickers and the team switcher. */
export function MenuRow({
  label,
  hint,
  left,
  right,
  count,
  checked,
  current,
  danger,
  quiet,
  onPress,
  minHeight = 44,
}: MenuRowProps) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        { minHeight, backgroundColor: pressed || current ? theme.bgActive : "transparent" },
      ]}
    >
      {left ? <View style={styles.menuRowIcon}>{left}</View> : null}
      <View style={styles.flex1}>
        <Text
          numberOfLines={1}
          style={[
            styles.menuRowLabel,
            { color: danger ? theme.p1Urgent : quiet ? theme.textSecondary : theme.textPrimary },
          ]}
        >
          {label}
        </Text>
        {hint ? (
          <Text numberOfLines={1} style={[styles.menuRowHint, { color: theme.textTertiary }]}>
            {hint}
          </Text>
        ) : null}
      </View>
      {right}
      {count !== undefined ? (
        <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{count}</Text>
      ) : null}
      {checked ? <Icon name="Check" size={16} color={theme.focusRing} strokeWidth={2} /> : null}
    </Pressable>
  );
}

export function Divider({ inset = 0, vertical = 6 }: { inset?: number; vertical?: number }) {
  const { theme } = useOrbitTheme();
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.borderStrong,
        marginHorizontal: inset,
        marginVertical: vertical,
      }}
    />
  );
}

/** Small uppercase-free heading used above groups inside sheets and menus. */
export function GroupHeading({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const { theme } = useOrbitTheme();
  return (
    <Text style={[styles.groupHeading, { color: theme.textTertiary }, style]}>{children}</Text>
  );
}

/* ------------------------------------------------------------------ */
/* Glass surface, bottom sheet, popover                                 */
/* ------------------------------------------------------------------ */

/** `surface-z3`: blurred elevated glass with a hairline border and soft shadow. */
export function Glass({
  children,
  style,
  radius = 12,
  radii,
  drawer,
}: {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  radii?: ViewStyle;
  drawer?: boolean;
}) {
  const { theme, mode } = useOrbitTheme();
  const shape: ViewStyle = radii ?? { borderRadius: radius };
  return (
    <View style={[styles.glassShadow, shape, style]}>
      <View style={[StyleSheet.absoluteFill, shape, styles.clip]}>
        <BlurView
          intensity={mode === "dark" ? 50 : 60}
          tint={mode === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: drawer ? theme.bgDrawer : theme.bgElevated },
          ]}
        />
      </View>
      {children}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          shape,
          { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.borderStrong },
        ]}
      />
    </View>
  );
}

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Accessible name; also shown as a small heading when `showLabel` is set. */
  label?: string;
  showLabel?: boolean;
  /** Fixed height as a fraction of the window (command palette uses 0.85). */
  heightPct?: number;
  /** Fill the full available height (report and task detail). */
  full?: boolean;
  /** Wrap children in a ScrollView. Pass false when the body scrolls itself. */
  scroll?: boolean;
  footer?: React.ReactNode;
}

/**
 * Web `BottomSheet` on phones: floats 8px in from the sides and bottom, glass
 * surface, 22px top corners, grabber row, drag down to dismiss.
 */
export function BottomSheet(props: BottomSheetProps) {
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={props.onClose}>
      <SheetFrame {...props} onExited={() => setMounted(false)} />
    </Modal>
  );
}

/**
 * The sheet itself, without a Modal. Route screens presented as transparent
 * modals (report and task detail) render this directly.
 */
export function SheetFrame({
  open,
  onClose,
  onExited,
  children,
  label,
  showLabel,
  heightPct,
  full,
  scroll = true,
  footer,
}: BottomSheetProps & { onExited?: () => void }) {
  const { theme } = useOrbitTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const progress = useSharedValue(0);
  const dragY = useSharedValue(0);

  useEffect(() => {
    if (open) {
      dragY.value = 0;
      progress.value = withSpring(1, SHEET_SPRING);
    } else {
      progress.value = withTiming(0, { duration: 200 }, (finished) => {
        if (finished && onExited) runOnJS(onExited)();
      });
    }
    // onExited is intentionally read at call time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, progress, dragY]);

  const maxHeight = winH - insets.top - 36;
  const height = full ? maxHeight : heightPct ? Math.min(maxHeight, winH * heightPct) : undefined;
  const bottomPad = Math.max(insets.bottom - 16, 8);

  const drag = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .onUpdate((e) => {
      dragY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > 110 || e.velocityY > 900) {
        runOnJS(onClose)();
      } else {
        dragY.value = withSpring(0, SHEET_SPRING);
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * winH + dragY.value }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0, 1], "clamp"),
  }));

  return (
    <GestureHandlerRootView style={styles.flex1}>
      <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
        <Pressable
          accessibilityLabel="Close"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.bgScrim }]}
          onPress={onClose}
        />
      </Animated.View>
      <KeyboardAvoidingView
        pointerEvents="box-none"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.sheetHost}
      >
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={label}
          style={[styles.sheetOuter, { maxHeight, height }, sheetStyle]}
        >
          <Glass radii={styles.sheetShape} style={height ? styles.flex1 : { maxHeight }}>
            <GestureDetector gesture={drag}>
              <View>
                <View style={styles.grabberRow}>
                  <View style={[styles.grabber, { backgroundColor: tint(theme.textTertiary, 0.6) }]} />
                </View>
                {showLabel && label ? (
                  <Text style={[styles.sheetLabel, { color: theme.textPrimary }]}>{label}</Text>
                ) : null}
              </View>
            </GestureDetector>
            {scroll ? (
              <ScrollView
                style={styles.sheetScroll}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: footer ? 8 : bottomPad }}
              >
                {children}
              </ScrollView>
            ) : (
              <View style={[styles.sheetScroll, { paddingBottom: footer ? 0 : bottomPad }]}>
                {children}
              </View>
            )}
            {footer ? <View style={{ paddingBottom: bottomPad }}>{footer}</View> : null}
          </Glass>
        </Animated.View>
      </KeyboardAvoidingView>
    </GestureHandlerRootView>
  );
}

interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** The trigger; the popover hangs 6px under it (or above when short on room). */
  anchor: React.RefObject<ViewRef | null>;
  width?: number;
  align?: "start" | "end";
  children: React.ReactNode;
}

interface AnchorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Web `Popover` / `Picker`: glass menu anchored to its trigger. */
export function Popover({ open, onClose, anchor, width = 240, align = "start", children }: PopoverProps) {
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [rect, setRect] = useState<AnchorRect | null>(null);

  useEffect(() => {
    if (!open) {
      setRect(null);
      return;
    }
    const node = anchor.current;
    if (!node) {
      setRect({ x: 16, y: winH / 3, w: 0, h: 0 });
      return;
    }
    node.measureInWindow((x, y, w, h) => setRect({ x, y, w, h }));
  }, [open, anchor, winH]);

  if (!open || !rect) return null;

  const maxH = Math.min(380, winH * 0.55);
  const spaceBelow = winH - insets.bottom - (rect.y + rect.h) - 14;
  const below = spaceBelow >= Math.min(maxH, 220) || spaceBelow > rect.y - insets.top;
  const w = Math.min(width, winW - 24);
  const rawLeft = align === "end" ? rect.x + rect.w - w : rect.x;
  const left = Math.max(12, Math.min(winW - w - 12, rawLeft));
  const position: ViewStyle = below
    ? { top: rect.y + rect.h + 6, maxHeight: Math.min(maxH, Math.max(140, spaceBelow)) }
    : { bottom: winH - rect.y + 6, maxHeight: Math.min(maxH, Math.max(140, rect.y - insets.top - 14)) };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.popover, { left, width: w }, position]}>
        <Glass radius={12} style={{ maxHeight: position.maxHeight }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.popoverBody}
          >
            {children}
          </ScrollView>
        </Glass>
      </View>
    </Modal>
  );
}

/** Convenience: a ref plus open state for one anchored popover. */
export function usePopover() {
  const anchor = useRef<ViewRef | null>(null);
  const [open, setOpen] = useState(false);
  return { anchor, open, show: () => setOpen(true), hide: () => setOpen(false) };
}

/** Option row inside a picker popover (`px-3 min-h-[42px]`, check when selected). */
export function OptionRow({
  label,
  left,
  right,
  selected,
  onPress,
  danger,
}: {
  label: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  selected?: boolean;
  onPress?: () => void;
  danger?: boolean;
}) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        { backgroundColor: pressed ? theme.bgActive : "transparent" },
      ]}
    >
      {left}
      <Text
        numberOfLines={1}
        style={[styles.optionText, { color: danger ? theme.p1Urgent : theme.textPrimary }]}
      >
        {label}
      </Text>
      {right}
      {selected ? <Icon name="Check" size={14} color={theme.accentPrimary} strokeWidth={2} /> : null}
    </Pressable>
  );
}

/** Empty / helper copy centred in a view (meta, tertiary). */
export function EmptyNote({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  const { theme } = useOrbitTheme();
  return (
    <Text style={[TYPE.meta, styles.emptyNote, { color: theme.textTertiary }, style]}>{children}</Text>
  );
}

/** Web `ago()`: "now", "5m", "5h", "3d", "2mo". */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.floor(mo / 12)}y`;
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  clip: { overflow: "hidden" },
  tabular: { fontVariant: ["tabular-nums"] },
  accountBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginLeft: -4,
    alignItems: "center",
    justifyContent: "center",
  },
  backSlot: { marginLeft: -6 },
  headerRow: { height: 48, flexDirection: "row", alignItems: "center", gap: 6 },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
  },
  headerTitleCenter: { alignItems: "center" },
  badgeDot: {
    position: "absolute",
    top: 3,
    right: 2,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeDotText: { color: "#FFFFFF", fontSize: 9.5, fontWeight: "700" },
  primarySquare: { width: 36, height: 36, borderRadius: 8, marginLeft: 2 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  btnText: { fontSize: 13, fontWeight: "600" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, lineHeight: 16 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: { fontSize: 11, lineHeight: 14, fontWeight: "500" },
  ring: { flexDirection: "row", alignItems: "center", gap: 6 },
  segWrap: {
    flexDirection: "row",
    alignItems: "center",
    padding: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  seg: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segText: { fontSize: 13.5, fontWeight: "500" },
  switchTrack: { width: 34, height: 20, borderRadius: 10, padding: 2 },
  switchKnob: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 1.5,
    shadowOffset: { width: 0, height: 1 },
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  menuRowIcon: { width: 20, alignItems: "center", justifyContent: "center" },
  menuRowLabel: { fontSize: 14.5, lineHeight: 19, fontWeight: "500" },
  menuRowHint: { fontSize: 12, lineHeight: 15, marginTop: 1 },
  groupHeading: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
    letterSpacing: 0.1,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
  },
  glassShadow: {
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  sheetHost: { flex: 1, justifyContent: "flex-end", paddingHorizontal: 8, paddingBottom: 8 },
  sheetOuter: { width: "100%" },
  sheetScroll: { flexShrink: 1, flexGrow: 1, minHeight: 0 },
  sheetShape: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
  },
  grabberRow: { height: 24, alignItems: "center", justifyContent: "center" },
  grabber: { width: 36, height: 5, borderRadius: 3 },
  sheetLabel: { fontSize: 15, fontWeight: "600", paddingHorizontal: 20, paddingBottom: 6 },
  popover: { position: "absolute" },
  popoverBody: { padding: 6 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  optionText: { flex: 1, fontSize: 14.5, fontWeight: "400" },
  emptyNote: { textAlign: "center", paddingVertical: 24 },
});
