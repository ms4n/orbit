import { useEffect, useState } from "react";
import { Bell, Copy, Download, Fingerprint, KeyRound, Layers, Trash2, Upload, Activity } from "./ui/Icon";
import { PasskeySettings } from "./PasskeySettings";
import { ReportsSettings } from "./ReportsSettings";
import type { ActivityLogEntry, ApiToken } from "@orbit/shared";
import { api } from "../lib/api";
import { Badge, Button, Input, SpotlightDialog } from "./ui";

export type SettingsTab = "mcp" | "passkeys" | "reports" | "data" | "activity" | "push";

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  onRefreshData: () => void;
}

export function SettingsModal({ open, initialTab, onClose, onRefreshData }: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? "mcp");

  useEffect(() => {
    if (open && initialTab) setTab(initialTab);
  }, [open, initialTab]);
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [newTokenName, setNewTokenName] = useState("");
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityLogEntry[]>([]);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (tab === "mcp") {
      api.listApiTokens().then((r) => setTokens(r.tokens)).catch(() => {});
    } else if (tab === "activity") {
      api.listActivity().then((r) => setActivity(r.entries)).catch(() => {});
    }
  }, [open, tab]);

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
      className="max-w-[620px] p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        {/* Phones: the tabs scroll sideways so Done stays reachable. */}
        <div className="min-w-0 flex items-center gap-1.5 max-md:overflow-x-auto [scrollbar-width:none]">
          {(
            [
              ["mcp", "MCP & Tokens", KeyRound],
              ["passkeys", "Passkeys", Fingerprint],
              ["reports", "Teams & Projects", Layers],
              ["data", "Export / Import", Download],
              ["activity", "Activity Log", Activity],
              ["push", "Reminders", Bell],
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              key={id}
              size="sm"
              variant={tab === id ? "subtle" : "ghost"}
              className="shrink-0 whitespace-nowrap max-md:h-8"
              onClick={() => setTab(id)}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
              {label}
            </Button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="shrink-0 max-md:h-8" onClick={onClose}>Done</Button>
      </div>

      {tab === "mcp" && (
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

          <div className="space-y-1.5 max-h-[180px] overflow-y-auto">
            {tokens.length === 0 ? (
              <p className="orbit-meta text-[var(--text-tertiary)]">No active API tokens yet.</p>
            ) : (
              tokens.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between px-3 py-2 rounded-[8px] border border-[var(--border-hairline)] text-[12.5px]"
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

      {tab === "passkeys" && open && <PasskeySettings />}
      {tab === "reports" && open && <ReportsSettings />}

      {tab === "data" && (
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

      {tab === "activity" && (
        <div className="space-y-1.5 max-h-[280px] overflow-y-auto">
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

      {tab === "push" && (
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
    </SpotlightDialog>
  );
}
