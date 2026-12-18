import { useEffect, useState } from "react";
import { Bell, ChevronLeft, ChevronRight, Copy, Download, Fingerprint, KeyRound, Layers, Trash2, Upload, Activity } from "./ui/Icon";
import { PasskeySettings } from "./PasskeySettings";
import { ReportsSettings } from "./ReportsSettings";
import type { ActivityLogEntry, ApiToken } from "@orbit/shared";
import { api } from "../lib/api";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Badge, Button, Input, SpotlightClose, SpotlightDialog, cn } from "./ui";

export type SettingsTab = "mcp" | "passkeys" | "reports" | "data" | "activity" | "push";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  onRefreshData: () => void;
}

const SECTIONS: Record<SettingsTab, { label: string; hint: string; Icon: typeof Layers; tint: PaletteKey }> = {
  reports: { label: "Teams & Projects", hint: "Teams, projects and the public board", Icon: Layers, tint: "blue" },
  mcp: { label: "MCP & Tokens", hint: "Connect Claude Code, Cursor and other tools", Icon: KeyRound, tint: "indigo" },
  passkeys: { label: "Passkeys", hint: "Sign in with Face ID or Touch ID", Icon: Fingerprint, tint: "green" },
  data: { label: "Export / Import", hint: "Download or restore your tasks", Icon: Download, tint: "orange" },
  activity: { label: "Activity Log", hint: "Recent changes from you and MCP", Icon: Activity, tint: "gray" },
  push: { label: "Reminders", hint: "Notifications for due tasks", Icon: Bell, tint: "red" },
};

/** Wide screens: one row of tabs. */
const TAB_ORDER: SettingsTab[] = ["mcp", "passkeys", "reports", "data", "activity", "push"];

/** Phones: an iOS-style grouped list, the section used most first. */
const HUB_GROUPS: Array<{ title: string; ids: SettingsTab[] }> = [
  { title: "Workspace", ids: ["reports", "mcp", "passkeys"] },
  { title: "Data", ids: ["data", "activity", "push"] },
];

/**
 * Settings. Wide screens: a Spotlight panel with a title row and a row of
 * tabs under it. Phones: a bottom sheet that opens on a grouped list of
 * sections; a tap drills into one, with a Settings back button. Done always
 * has its own place in the title row, apart from the sections.
 */
export function SettingsModal({ open, initialTab, onClose, onRefreshData }: SettingsModalProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  /** The section shown; null is the phone's section list. */
  const [tab, setTab] = useState<SettingsTab | null>(initialTab ?? null);
  const active: SettingsTab | null = tab ?? (isDesktop ? "mcp" : null);

  // Opening on a section shows it; otherwise phones start from the list and wide screens keep the last tab.
  useEffect(() => {
    if (!open) return;
    setTab((prev) => initialTab ?? (isDesktop ? prev : null));
  }, [open, initialTab, isDesktop]);
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [newTokenName, setNewTokenName] = useState("");
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityLogEntry[]>([]);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (active === "mcp") {
      api.listApiTokens().then((r) => setTokens(r.tokens)).catch(() => {});
    } else if (active === "activity") {
      api.listActivity().then((r) => setActivity(r.entries)).catch(() => {});
    }
  }, [open, active]);
  const handleCreateToken = async () => {
    if (!newTokenName.trim()) return;
    const res = await api.createApiToken(
      newTokenName.trim(),
      "tasks:read tasks:write projects:read projects:write reports:read reports:write"
    );
    setCreatedPlaintext(res.plaintext);
    setNewTokenName("");
    setTokens((prev) => [res.token, ...prev]);
  };

  const handleImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const preview = await api.importWorkspace({
        dryRun: false,
        projects: parsed.projects ?? [],
        tasks: parsed.tasks ?? [],
      });
      setImportStatus(
        `Imported ${preview.tasksImported ?? 0} tasks (${preview.duplicatesSkipped ?? 0} duplicates skipped).`
      );
      onRefreshData();
    } catch {
      setImportStatus("Invalid JSON export file.");
    }
  };

  const handleEnablePush = async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setPushStatus("Web Push is not supported in this browser.");
      return;
    }
    const perm = await Notification.requestPermission();
    setPushStatus(
      perm === "granted"
        ? "Notifications enabled. Configure VAPID keys in Wrangler secrets to deliver background push."
        : "Notification permission denied."
    );
  };

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Orbit Settings"
      className="max-w-[620px] md:p-5 md:space-y-4"
      // A fixed height, so moving between the list and a section never resizes the sheet.
      sheetClassName="h-[min(90dvh,calc(100dvh-env(safe-area-inset-top)-12px))]"
    >
      {/* Title row: Done never shares a line with the sections. */}
      <div className="shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 max-md:px-2 max-md:pb-2 max-md:min-h-11">
        <div className="min-w-0 flex">
          {!isDesktop && active && (
            <button
              type="button"
              data-haptic
              onClick={() => setTab(null)}
              className="inline-flex items-center gap-0.5 h-11 pl-1 pr-2 -my-1 rounded-[10px] text-[15px] text-[var(--accent-primary)] active:opacity-60 cursor-pointer touch-manipulation"
            >
              <ChevronLeft className="w-5 h-5" strokeWidth={2} />
              Settings
            </button>
          )}
          {isDesktop && <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Settings</h2>}
        </div>
        {!isDesktop && active ? (
          <h2 className="min-w-0 truncate text-center text-[16px] font-semibold tracking-[-0.015em]">{SECTIONS[active].label}</h2>
        ) : (
          <span />
        )}
        <div className="flex justify-end">
          <SpotlightClose>
            {(close) => (
              <Button
                size="sm"
                variant="ghost"
                className="shrink-0 max-md:h-11 max-md:px-3 max-md:text-[15px] max-md:font-semibold max-md:!text-[var(--accent-primary)] max-md:hover:bg-transparent"
                onClick={close}
              >
                Done
              </Button>
            )}
          </SpotlightClose>
        </div>
      </div>

      {/* Wide screens: tabs on their own row, wrapping rather than clipping. */}
      {isDesktop && (
        <div role="tablist" aria-label="Settings sections" className="flex flex-wrap items-center gap-1 border-b border-[var(--border-hairline)] pb-3">
          {TAB_ORDER.map((id) => {
            const { label, Icon } = SECTIONS[id];
            return (
              <Button
                key={id}
                role="tab"
                aria-selected={active === id}
                size="sm"
                variant={active === id ? "subtle" : "ghost"}
                className="shrink-0 whitespace-nowrap"
                onClick={() => setTab(id)}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                {label}
              </Button>
            );
          })}
        </div>
      )}

      {/* Phones: the section list. */}
      {!isDesktop && !active && (
        <nav aria-label="Settings sections" className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 space-y-6">
          <h2 className="px-1 text-[28px] leading-[34px] font-bold tracking-[-0.02em]">Settings</h2>
          {HUB_GROUPS.map((g) => (
            <section key={g.title} className="space-y-1.5">
              <div className="px-4 text-[12.5px] font-medium uppercase tracking-[0.02em] text-[var(--text-tertiary)]">{g.title}</div>
              <div className="rounded-[14px] bg-[var(--bg-hover)] overflow-hidden">
                {g.ids.map((id, i) => {
                  const { label, hint, Icon, tint } = SECTIONS[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      data-haptic
                      onClick={() => setTab(id)}
                      className="w-full flex items-center gap-3 pl-3.5 text-left active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                    >
                      <span
                        aria-hidden
                        className="w-[30px] h-[30px] shrink-0 inline-flex items-center justify-center rounded-[8px] text-white"
                        style={{ backgroundColor: paletteVar(tint) }}
                      >
                        <Icon className="w-[17px] h-[17px]" strokeWidth={1.75} />
                      </span>
                      <span
                        className={cn(
                          "flex-1 min-w-0 flex items-center gap-2 min-h-[56px] py-2 pr-3",
                          i > 0 && "border-t border-[var(--border-hairline)]"
                        )}
                      >
                        <span className="flex-1 min-w-0">
                          <span className="block truncate text-[15px] leading-[20px] text-[var(--text-primary)]">{label}</span>
                          <span className="block truncate text-[12.5px] leading-[17px] text-[var(--text-tertiary)]">{hint}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={2} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </nav>
      )}

      {active && (
        // Phones: the section scrolls under a fixed title row.
        <div key={active} className="max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain max-md:px-4 max-md:pt-1 max-md:pb-4">
          {active === "mcp" && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <Input
                  value={newTokenName}
                  onChange={(e) => setNewTokenName(e.target.value)}
                  placeholder="Token name (e.g. Claude Code / Cursor)"
                />
                <Button variant="primary" size="md" onClick={handleCreateToken}>
                  Generate
                </Button>
              </div>

              {createdPlaintext && (
                <div className="rounded-[9px] p-3 bg-[var(--accent-soft)] space-y-1.5 text-[12px]">
                  <div className="font-medium text-[var(--accent-primary)]">
                    Copy this Bearer token now. It won&apos;t be shown again:
                  </div>
                  <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] break-all">
                    <span>{createdPlaintext}</span>
                    <Button
                      size="icon"
                      variant="subtle"
                      onClick={() => navigator.clipboard.writeText(createdPlaintext)}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5 md:max-h-[180px] md:overflow-y-auto">
                {tokens.length === 0 ? (
                  <p className="orbit-meta text-[var(--text-tertiary)]">No active API tokens yet.</p>
                ) : (
                  tokens.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 max-md:min-h-12 rounded-[8px] max-md:rounded-[10px] border border-[var(--border-hairline)] text-[12.5px] max-md:text-[13.5px]"
                    >
                      <div>
                        <span className="font-medium">{t.name}</span>{" "}
                        <span className="font-mono text-[11px] text-[var(--text-tertiary)]">
                          {t.tokenPrefix}…
                        </span>
                      </div>
                      <Button
                        variant="danger"
                        size="icon"
                        className="shrink-0 max-md:h-10 max-md:w-10"
                        aria-label={`Revoke ${t.name}`}
                        onClick={async () => {
                          await api.revokeApiToken(t.id);
                          setTokens((prev) => prev.filter((x) => x.id !== t.id));
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <div className="text-[11.5px] font-mono p-2.5 rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                MCP Endpoint: {window.location.origin}/mcp (Streamable HTTP · Bearer Auth)
              </div>
            </div>
          )}

          {active === "passkeys" && open && <PasskeySettings />}
          {active === "reports" && open && <ReportsSettings />}

          {active === "data" && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <a href="/api/v1/export?format=json" download="orbit-export.json">
                  <Button variant="subtle" size="md">
                    <Download className="w-4 h-4" strokeWidth={1.5} /> Export JSON
                  </Button>
                </a>
                <a href="/api/v1/export?format=csv" download="orbit-export.csv">
                  <Button variant="subtle" size="md">
                    <Download className="w-4 h-4" strokeWidth={1.5} /> Export CSV
                  </Button>
                </a>
                <label className="inline-flex">
                  <input
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImportFile(file);
                    }}
                  />
                  <span className="inline-flex items-center gap-2 h-9 px-3.5 rounded-[9px] text-[13.5px] font-medium bg-[var(--bg-hover)] border border-[var(--border-hairline)] cursor-pointer hover:bg-[var(--border-hairline)]">
                    <Upload className="w-4 h-4" strokeWidth={1.5} /> Import JSON
                  </span>
                </label>
              </div>
              {importStatus && <p className="orbit-meta text-[var(--status-success)]">{importStatus}</p>}
            </div>
          )}

          {active === "activity" && (
            <div className="space-y-1.5 md:max-h-[280px] md:overflow-y-auto">
              {activity.length === 0 ? (
                <p className="orbit-meta text-[var(--text-tertiary)]">No activity recorded yet.</p>
              ) : (
                activity.map((e) => (
                  <div
                    key={e.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[7px] border border-[var(--border-hairline)] text-[12px]"
                  >
                    <span className="truncate">{e.summary}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge tone={e.source === "mcp" ? "waiting" : "neutral"}>{e.source}</Badge>
                      <span className="text-[11px] text-[var(--text-tertiary)] tabular-nums">
                        {new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {active === "push" && (
            <div className="space-y-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Orbit runs a Cloudflare Cron Trigger every 5 minutes to dispatch due task reminders via Web Push (macOS &amp; iOS 16.4+ Home Screen PWAs).
              </p>
              <Button variant="primary" size="md" onClick={handleEnablePush}>
                <Bell className="w-4 h-4" strokeWidth={1.5} /> Enable Browser Notifications
              </Button>
              {pushStatus && <p className="orbit-meta text-[var(--text-secondary)]">{pushStatus}</p>}
            </div>
          )}
        </div>
      )}
    </SpotlightDialog>
  );
}
