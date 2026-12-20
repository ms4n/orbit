import React, { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import * as Clipboard from "expo-clipboard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Icon, type IconName } from "../src/components/icons/Icon";
import { Badge, Button, IconButton, OrbitSwitch, Segmented, SheetFrame } from "../src/components/ui";
import { queryKeys, useBootstrap, useOrbitMutations, useReports } from "../src/hooks/useOrbitData";
import { api } from "../src/lib/api";
import { useAuth } from "../src/lib/auth";
import { getBiometricCapability, getBiometricLockEnabled, setBiometricLockEnabled } from "../src/lib/biometrics";
import { haptics } from "../src/lib/haptics";
import { getNotificationsEnabled, setNotificationsEnabled, syncNativeRemindersAndBadge } from "../src/lib/notifications";
import { flushOfflineMutations, listOfflineMutations } from "../src/lib/offlineQueue";
import { useOrbitTheme } from "../src/theme/ThemeProvider";
import { TYPE, type OrbitTheme, type ThemePreference } from "../src/theme/tokens";
import { getActiveLiveActivityCount, stopOrbitLiveActivity } from "../src/widgets/OrbitFocusActivity";
import { syncOrbitTodayWidget } from "../src/widgets/OrbitTodayWidget";

type SettingsTab = "mcp" | "appearance" | "security" | "activity" | "push" | "sync" | "widgets";
type PaletteKey = keyof OrbitTheme["palette"];

const SECTIONS: Record<SettingsTab, { label: string; hint: string; icon: IconName; tint: PaletteKey }> = {
  mcp: { label: "MCP & Tokens", hint: "Connect Claude Code, Cursor and other tools", icon: "Key", tint: "indigo" },
  appearance: { label: "Appearance", hint: "Dark, light or match the system", icon: "Palette", tint: "purple" },
  security: { label: "App Lock", hint: "Unlock Orbit with Face ID or Touch ID", icon: "Fingerprint", tint: "green" },
  activity: { label: "Activity Log", hint: "Recent changes from you and MCP", icon: "Activity", tint: "gray" },
  push: { label: "Reminders", hint: "Notifications for due tasks", icon: "Bell", tint: "red" },
  sync: { label: "Sync & Server", hint: "Offline changes and the server in use", icon: "RefreshCw", tint: "blue" },
  widgets: { label: "Widgets & Live Activities", hint: "Home Screen and Dynamic Island", icon: "Widget", tint: "orange" },
};

/** Phones: an iOS-style grouped list, the section used most first. */
const HUB_GROUPS: { title: string; ids: SettingsTab[] }[] = [
  { title: "Workspace", ids: ["mcp", "appearance", "security"] },
  { title: "Data", ids: ["activity", "push", "sync"] },
  { title: "This device", ids: ["widgets"] },
];

const TOKEN_SCOPES = "tasks:read tasks:write projects:read projects:write reports:read reports:write";

/**
 * Settings: web `SettingsModal` on phones. A sheet that opens on a grouped
 * list of sections; a tap drills into one, with a Settings back button and
 * Done in the title row.
 */
export default function SettingsScreen() {
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<SettingsTab | null>(null);

  return (
    <SheetFrame
      open={open}
      onClose={() => setOpen(false)}
      onExited={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
      label="Orbit Settings"
      full
      scroll={false}
    >
      <View style={styles.titleRow}>
        <View style={styles.titleSide}>
          {tab ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Settings"
              onPress={() => {
                haptics.light();
                setTab(null);
              }}
              style={({ pressed }) => [styles.back, pressed && styles.pressed]}
            >
              <Icon name="ChevronLeft" size={20} color={theme.accentPrimary} strokeWidth={2} />
              <Text style={[styles.backText, { color: theme.accentPrimary }]}>Settings</Text>
            </Pressable>
          ) : null}
        </View>
        {tab ? (
          <Text numberOfLines={1} style={[styles.titleText, { color: theme.textPrimary }]}>
            {SECTIONS[tab].label}
          </Text>
        ) : null}
        <View style={[styles.titleSide, styles.titleEnd]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setOpen(false)}
            style={({ pressed }) => [styles.done, pressed && styles.pressed]}
          >
            <Text style={[styles.doneText, { color: theme.accentPrimary }]}>Done</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={styles.flex1}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {tab === null ? (
          <View style={styles.hub}>
            <Text style={[styles.hubTitle, { color: theme.textPrimary }]}>Settings</Text>
            {HUB_GROUPS.map((g) => (
              <View key={g.title} style={styles.hubGroup}>
                <Text style={[styles.hubGroupTitle, { color: theme.textTertiary }]}>{g.title}</Text>
                <View style={[styles.hubCard, { backgroundColor: theme.bgHover }]}>
                  {g.ids.map((id, i) => {
                    const s = SECTIONS[id];
                    return (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        onPress={() => {
                          haptics.light();
                          setTab(id);
                        }}
                        style={({ pressed }) => [styles.hubRow, pressed && { backgroundColor: theme.bgActive }]}
                      >
                        <View style={[styles.hubIcon, { backgroundColor: theme.palette[s.tint] }]}>
                          <Icon name={s.icon} size={17} color="#FFFFFF" />
                        </View>
                        <View
                          style={[
                            styles.hubRowBody,
                            i > 0 && { borderTopWidth: 1, borderTopColor: theme.borderHairline },
                          ]}
                        >
                          <View style={styles.flex1}>
                            <Text numberOfLines={1} style={[styles.hubLabel, { color: theme.textPrimary }]}>
                              {s.label}
                            </Text>
                            <Text numberOfLines={1} style={[styles.hubHint, { color: theme.textTertiary }]}>
                              {s.hint}
                            </Text>
                          </View>
                          <Icon name="ChevronRight" size={16} color={theme.textTertiary} strokeWidth={2} />
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.section}>
            {tab === "mcp" ? <McpSection /> : null}
            {tab === "appearance" ? <AppearanceSection /> : null}
            {tab === "security" ? <SecuritySection /> : null}
            {tab === "activity" ? <ActivitySection /> : null}
            {tab === "push" ? <RemindersSection /> : null}
            {tab === "sync" ? <SyncSection /> : null}
            {tab === "widgets" ? <WidgetsSection /> : null}
          </View>
        )}
      </ScrollView>
    </SheetFrame>
  );
}

function McpSection() {
  const { theme } = useOrbitTheme();
  const qc = useQueryClient();
  const { user, serverUrl } = useAuth();
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: queryKeys.tokens(user?.email),
    queryFn: () => api.listApiTokens(),
    enabled: Boolean(user),
  });
  const tokens = (data?.tokens ?? []).filter((t) => !t.revokedAt);
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.tokens(user?.email) });

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.createApiToken(trimmed, TOKEN_SCOPES);
      setPlaintext(res.plaintext);
      setCopied(false);
      setName("");
      void refresh();
      haptics.success();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the token. Try again.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <View style={styles.inputRow}>
        <TextInput
          value={name}
          onChangeText={setName}
          onSubmitEditing={() => void create()}
          placeholder="Token name (e.g. Claude Code / Cursor)"
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          returnKeyType="done"
          style={[
            styles.input,
            { color: theme.textPrimary, backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        />
        <Button label="Generate" variant="primary" loading={creating} disabled={!name.trim()} onPress={() => void create()} />
      </View>

      {error ? <Text style={[TYPE.meta, { color: theme.p1Urgent }]}>{error}</Text> : null}

      {plaintext ? (
        <View style={[styles.plaintext, { backgroundColor: theme.accentSoft }]}>
          <Text style={[styles.plaintextTitle, { color: theme.accentPrimary }]}>
            Copy this Bearer token now. It won't be shown again:
          </Text>
          <View style={styles.plaintextRow}>
            <Text selectable style={[styles.mono, styles.flex1, { color: theme.textPrimary }]}>
              {plaintext}
            </Text>
            <IconButton
              icon={copied ? "Check" : "Copy"}
              label="Copy token"
              iconSize={15}
              onPress={() => {
                Clipboard.setStringAsync(plaintext)
                  .then(() => {
                    setCopied(true);
                    haptics.success();
                  })
                  .catch(() => {});
              }}
            />
          </View>
        </View>
      ) : null}

      <View style={styles.list}>
        {tokens.length === 0 ? (
          <Text style={[TYPE.meta, { color: theme.textTertiary }]}>No active API tokens yet.</Text>
        ) : (
          tokens.map((t) => (
            <View key={t.id} style={[styles.tokenRow, { borderColor: theme.borderHairline }]}>
              <Text numberOfLines={1} style={[styles.flex1, styles.tokenName, { color: theme.textPrimary }]}>
                {t.name} <Text style={[styles.monoSmall, { color: theme.textTertiary }]}>{t.tokenPrefix}…</Text>
              </Text>
              <IconButton
                icon="Trash2"
                label={`Revoke ${t.name}`}
                size={40}
                iconSize={15}
                color={theme.p1Urgent}
                onPress={() =>
                  Alert.alert("Revoke token?", `Revoke "${t.name}"? Tools using it stop working.`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Revoke",
                      style: "destructive",
                      onPress: () => {
                        api
                          .revokeApiToken(t.id)
                          .catch(() => {})
                          .finally(() => void refresh());
                      },
                    },
                  ])
                }
              />
            </View>
          ))
        )}
      </View>

      <View style={[styles.endpoint, { backgroundColor: theme.bgHover }]}>
        <Text selectable style={[styles.mono, { color: theme.textSecondary }]}>
          MCP Endpoint: {serverUrl}/mcp (Streamable HTTP · Bearer Auth)
        </Text>
      </View>
    </>
  );
}

function AppearanceSection() {
  const { theme, preference, setPreference } = useOrbitTheme();
  const options: { value: ThemePreference; label: string; icon: IconName }[] = [
    { value: "dark", label: "Dark", icon: "Moon" },
    { value: "light", label: "Light", icon: "Sun" },
    { value: "system", label: "System", icon: "Monitor" },
  ];
  return (
    <>
      <Text style={[styles.copy, { color: theme.textSecondary }]}>
        Orbit opens dark, like the web app. Pick light, or follow this device.
      </Text>
      <View style={styles.start}>
        <Segmented
          value={preference}
          onChange={setPreference}
          height={34}
          options={options.map((o) => ({
            value: o.value,
            a11y: o.label,
            node: (active: boolean) => (
              <View style={styles.themeOption}>
                <Icon name={o.icon} size={15} color={active ? theme.textPrimary : theme.textTertiary} />
                <Text style={[styles.themeLabel, { color: active ? theme.textPrimary : theme.textTertiary }]}>
                  {o.label}
                </Text>
              </View>
            ),
          }))}
        />
      </View>
    </>
  );
}

function SecuritySection() {
  const { theme } = useOrbitTheme();
  const [available, setAvailable] = useState(false);
  const [label, setLabel] = useState("Face ID");
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getBiometricCapability(), getBiometricLockEnabled()])
      .then(([cap, on]) => {
        setAvailable(cap.available);
        setLabel(cap.label);
        setEnabled(on);
      })
      .catch(() => {});
  }, []);

  const toggle = async (next: boolean) => {
    haptics.light();
    setNote(null);
    const result = await setBiometricLockEnabled(next);
    setEnabled(result);
    if (next && !result) setNote(`Set up ${label} in this device's settings first.`);
  };

  return (
    <>
      <SwitchRow
        title={`${label} lock`}
        hint={available ? `Ask for ${label} whenever Orbit opens` : "Not set up on this device"}
        value={enabled}
        disabled={!available && !enabled}
        onChange={(next) => void toggle(next)}
      />
      {note ? <Text style={[TYPE.meta, { color: theme.p1Urgent }]}>{note}</Text> : null}
    </>
  );
}

function ActivitySection() {
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ["activity", user?.email],
    queryFn: () => api.listActivity(),
    enabled: Boolean(user),
  });
  const entries = data?.entries ?? [];
  if (entries.length === 0) {
    return (
      <Text style={[TYPE.meta, { color: theme.textTertiary }]}>
        {isLoading ? "Loading activity..." : "No activity recorded yet."}
      </Text>
    );
  }
  return (
    <View style={styles.list}>
      {entries.map((e) => (
        <View key={e.id} style={[styles.activityRow, { borderColor: theme.borderHairline }]}>
          <Text numberOfLines={1} style={[styles.flex1, styles.activityText, { color: theme.textPrimary }]}>
            {e.summary}
          </Text>
          <Badge tone={e.source === "mcp" ? "waiting" : "neutral"} label={e.source} />
          <Text style={[styles.activityTime, { color: theme.textTertiary }]}>
            {new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </Text>
        </View>
      ))}
    </View>
  );
}

function RemindersSection() {
  const { theme } = useOrbitTheme();
  const { data: bootstrap } = useBootstrap();
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    getNotificationsEnabled()
      .then(setEnabled)
      .catch(() => {});
  }, []);

  const toggle = async (next: boolean) => {
    haptics.light();
    setNote(null);
    const result = await setNotificationsEnabled(next);
    setEnabled(result);
    if (result && bootstrap) await syncNativeRemindersAndBadge(bootstrap).catch(() => {});
    else if (next && !result) setNote("Allow notifications for Orbit in this device's settings first.");
  };

  return (
    <>
      <Text style={[styles.copy, { color: theme.textSecondary }]}>
        Orbit schedules due task reminders on this device, so they arrive even offline, and keeps the app badge in step
        with Today.
      </Text>
      <SwitchRow
        title="Task reminders & badge"
        hint="Notifications for due tasks"
        value={enabled}
        onChange={(next) => void toggle(next)}
      />
      {note ? <Text style={[TYPE.meta, { color: theme.p1Urgent }]}>{note}</Text> : null}
    </>
  );
}

function SyncSection() {
  const { theme } = useOrbitTheme();
  const { serverUrl } = useAuth();
  const { invalidateAll } = useOrbitMutations();
  const [queued, setQueued] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const refreshQueue = () => {
    listOfflineMutations()
      .then((list) => setQueued(list.length))
      .catch(() => {});
  };
  useEffect(refreshQueue, []);

  const flush = async () => {
    setSyncing(true);
    setStatus(null);
    try {
      const res = await flushOfflineMutations();
      refreshQueue();
      invalidateAll();
      setStatus(`Sent ${res.flushed} queued change${res.flushed === 1 ? "" : "s"}. ${res.remaining} still waiting.`);
      haptics.success();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn't sync. Try again.");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <>
      <View style={[styles.infoCard, { borderColor: theme.borderHairline }]}>
        <InfoRow label="Server" value={serverUrl.replace(/^https?:\/\//, "")} />
        <View style={[styles.infoDivider, { backgroundColor: theme.borderHairline }]} />
        <InfoRow label="Offline queue" value={queued === 0 ? "Everything is synced" : `${queued} change${queued === 1 ? "" : "s"} waiting`} />
      </View>
      <View style={styles.start}>
        <Button label="Sync now" icon="RefreshCw" loading={syncing} onPress={() => void flush()} />
      </View>
      {status ? <Text style={[TYPE.meta, { color: theme.textSecondary }]}>{status}</Text> : null}
    </>
  );
}

function WidgetsSection() {
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();
  const [status, setStatus] = useState<string | null>(null);

  return (
    <>
      <Text style={[styles.copy, { color: theme.textSecondary }]}>
        The Orbit Today widget and the Dynamic Island follow your tasks. Refresh the widget if it looks out of date.
      </Text>
      <View style={styles.buttonRow}>
        <Button
          label="Refresh widget"
          icon="Widget"
          onPress={() => {
            haptics.light();
            syncOrbitTodayWidget(bootstrap, reportsData, user?.email);
            setStatus("Home Screen widget updated.");
          }}
        />
        {Platform.OS === "ios" ? (
          <Button
            label="Stop Live Activity"
            icon="Live"
            onPress={async () => {
              const count = getActiveLiveActivityCount();
              await stopOrbitLiveActivity();
              haptics.light();
              setStatus(count > 0 ? "Live Activity ended." : "No Live Activity is running.");
            }}
          />
        ) : null}
      </View>
      {status ? <Text style={[TYPE.meta, { color: theme.textSecondary }]}>{status}</Text> : null}
      <View style={[styles.endpoint, { backgroundColor: theme.bgHover }]}>
        <Text style={[styles.mono, { color: theme.textSecondary }]}>
          Engine: SDK 58 · Hermes · React Compiler · {isLiquidGlassAvailable() ? "Liquid Glass" : "Blur"}
        </Text>
      </View>
    </>
  );
}

function SwitchRow({
  title,
  hint,
  value,
  disabled,
  onChange,
}: {
  title: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const { theme } = useOrbitTheme();
  return (
    <View style={[styles.switchRow, { backgroundColor: theme.bgHover }]}>
      <View style={styles.flex1}>
        <Text style={[styles.hubLabel, { color: theme.textPrimary }]}>{title}</Text>
        <Text style={[styles.hubHint, { color: theme.textTertiary }]}>{hint}</Text>
      </View>
      <OrbitSwitch value={value} disabled={disabled} onChange={onChange} label={title} />
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const { theme } = useOrbitTheme();
  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: theme.textTertiary }]}>{label}</Text>
      <Text numberOfLines={1} style={[styles.infoValue, { color: theme.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.6 },
  titleRow: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingBottom: 8 },
  titleSide: { flex: 1, flexDirection: "row" },
  titleEnd: { justifyContent: "flex-end" },
  back: { height: 44, flexDirection: "row", alignItems: "center", gap: 2, paddingLeft: 4, paddingRight: 8, borderRadius: 10 },
  backText: { fontSize: 15 },
  titleText: { flexShrink: 1, textAlign: "center", fontSize: 16, fontWeight: "600", letterSpacing: -0.24 },
  done: { height: 44, paddingHorizontal: 12, justifyContent: "center" },
  doneText: { fontSize: 15, fontWeight: "600" },
  scroll: { paddingHorizontal: 16, paddingBottom: 24 },
  hub: { gap: 24 },
  hubTitle: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.56, paddingHorizontal: 4 },
  hubGroup: { gap: 6 },
  hubGroupTitle: {
    fontSize: 12.5,
    fontWeight: "500",
    textTransform: "uppercase",
    letterSpacing: 0.25,
    paddingHorizontal: 16,
  },
  hubCard: { borderRadius: 14, overflow: "hidden" },
  hubRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14 },
  hubIcon: { width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  hubRowBody: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingRight: 12,
  },
  hubLabel: { fontSize: 15, lineHeight: 20 },
  hubHint: { fontSize: 12.5, lineHeight: 17 },
  section: { gap: 16, paddingTop: 4 },
  copy: { fontSize: 13, lineHeight: 19 },
  start: { flexDirection: "row" },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, height: 36, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, fontSize: 13.5 },
  plaintext: { borderRadius: 9, padding: 12, gap: 6 },
  plaintextTitle: { fontSize: 12, fontWeight: "500" },
  plaintextRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  mono: { fontFamily: MONO, fontSize: 11.5, lineHeight: 16 },
  monoSmall: { fontFamily: MONO, fontSize: 11, fontWeight: "400" },
  list: { gap: 6 },
  tokenRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  tokenName: { fontSize: 13.5, fontWeight: "500" },
  endpoint: { borderRadius: 8, padding: 10 },
  themeOption: { flexDirection: "row", alignItems: "center", gap: 6 },
  themeLabel: { fontSize: 13, fontWeight: "500" },
  switchRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
  },
  activityRow: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
  },
  activityText: { fontSize: 12.5 },
  activityTime: { fontSize: 11, fontVariant: ["tabular-nums"] },
  infoCard: { borderRadius: 10, borderWidth: 1 },
  infoRow: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12 },
  infoDivider: { height: 1 },
  infoLabel: { fontSize: 13 },
  infoValue: { flex: 1, textAlign: "right", fontSize: 13.5, fontWeight: "500" },
});
