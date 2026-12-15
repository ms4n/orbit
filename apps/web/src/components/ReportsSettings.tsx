import { useEffect, useState } from "react";
import type { ReportSettings } from "@orbit/shared";
import { Badge, Button, Input, ProjectDot } from "./ui";
import { Check, Copy, ExternalLink, Globe, MoreHorizontal, RotateCcw } from "./ui/Icon";
import { ProjectMenu } from "./ProjectMenu";
import { useReports } from "../hooks/useReports";
import { api } from "../lib/api";
import { reportsApi } from "../lib/reportsApi";
import { nextProjectColor } from "../lib/colors";
import { openExternal } from "../lib/desktop";

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="icon"
      variant="subtle"
      aria-label={label}
      title={label}
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check className="w-3.5 h-3.5" strokeWidth={2} /> : <Copy className="w-3.5 h-3.5" />}
    </Button>
  );
}

/**
 * Settings for the Bug Reports and Feature Requests boards: their projects
 * (and which are public), the public board link, an API key for the team's
 * own service, and the webhook (owner only).
 */
export function ReportsSettings() {
  const { projects, reports, createProject, updateProject, deleteProject } = useReports();
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [settings, setSettings] = useState<ReportSettings | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [keyName, setKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  useEffect(() => {
    reportsApi
      .getSettings()
      .then((s) => {
        setSettings(s);
        setWebhookUrl(s.webhookUrl ?? "");
        setIsOwner(true);
      })
      .catch(() => setIsOwner(false));
  }, []);

  const publicUrl = `${window.location.origin}/board`;
  const apiBase = `${window.location.origin}/api/v1/reports`;
  const docsUrl = `${window.location.origin}/docs/reports-api.md`;
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong.");

  const addProject = () => {
    const name = newName.trim();
    if (!name) return;
    setError(null);
    createProject.mutate(
      { name, color: nextProjectColor(projects.map((p) => p.color)) },
      { onSuccess: () => setNewName(""), onError: fail }
    );
  };

  const saveWebhook = async (rotateSecret = false) => {
    setWebhookStatus(null);
    try {
      const next = await reportsApi.updateSettings({ webhookUrl: webhookUrl.trim() || null, rotateSecret });
      setSettings(next);
      setWebhookStatus(rotateSecret ? "New secret made. Update your service." : "Saved.");
    } catch (e) {
      setWebhookStatus(e instanceof Error ? e.message : "Couldn't save.");
    }
  };

  return (
    <div className="space-y-5 max-h-[60vh] max-md:max-h-none overflow-y-auto -mx-1 px-1">
      {/* Projects */}
      <section className="space-y-2">
        <div>
          <div className="orbit-section-header text-[var(--text-tertiary)]">Projects</div>
          <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
            What reports can belong to. Separate from your own task projects. Public ones show on In the Works, your public board.
          </p>
        </div>
        <div className="space-y-1.5">
          {projects.map((p) => {
            const count = reports.filter((r) => r.projectId === p.id).length;
            return (
              <div
                key={p.id}
                className="flex items-center gap-2 px-3 py-2 rounded-[8px] border border-[var(--border-hairline)] text-[12.5px]"
              >
                <ProjectDot color={p.color} />
                <span className="font-medium flex-1 min-w-0 truncate">{p.name}</span>
                <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{count}</span>
                <label
                  className={`inline-flex items-center gap-1.5 orbit-meta select-none ${isOwner ? "cursor-pointer text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]"}`}
                  title={isOwner ? "Show this project's reports on In the Works, your public board" : "Only the Orbit owner can change this"}
                >
                  <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                  Public
                  <input
                    type="checkbox"
                    className="accent-[var(--accent-primary)] w-3.5 h-3.5 cursor-pointer disabled:cursor-default"
                    checked={p.isPublic}
                    disabled={!isOwner}
                    onChange={(e) =>
                      updateProject.mutate({ id: p.id, data: { isPublic: e.target.checked } }, { onError: fail })
                    }
                  />
                </label>
                <ProjectMenu
                  project={p}
                  open={menuFor === p.id}
                  onOpenChange={(o) => setMenuFor(o ? p.id : null)}
                  onUpdate={(data) => updateProject.mutate({ id: p.id, data }, { onError: fail })}
                  onDelete={() => deleteProject.mutate(p.id, { onError: fail })}
                  deleteNote="Its reports stay, without a project."
                  align="end"
                >
                  <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`}>
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </Button>
                </ProjectMenu>
              </div>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addProject();
            }}
            placeholder="New project (e.g. Storefront, Admin app)"
          />
          <Button variant="primary" size="md" onClick={addProject} disabled={!newName.trim()}>
            Add
          </Button>
        </div>
        {error && <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">{error}</p>}
      </section>

      {/* Public board */}
      <section className="space-y-2">
        <div className="orbit-section-header text-[var(--text-tertiary)]">In the Works (public board)</div>
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] bg-[var(--bg-hover)]">
          <span className="font-mono text-[11.5px] text-[var(--text-secondary)] truncate">{publicUrl}</span>
          <span className="flex items-center gap-1 shrink-0">
            <CopyButton text={publicUrl} label="Copy link" />
            <Button size="icon" variant="subtle" aria-label="Open" title="Open" onClick={() => openExternal(publicUrl)}>
              <ExternalLink className="w-3.5 h-3.5" />
            </Button>
          </span>
        </div>
        <p className="orbit-meta text-[var(--text-tertiary)]">
          Read-only, anyone with the link. Shows public projects only. Owners, reporters and email addresses are never shown,
          and any report can be hidden from its panel.
        </p>
      </section>

      {/* API key */}
      <section className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="orbit-section-header text-[var(--text-tertiary)]">API key for your service</div>
            <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
              Can read and file reports only, not your tasks. Send it as a Bearer token.
            </p>
          </div>
          <Button variant="ghost" size="sm" className="shrink-0" title="Open the reports API docs" onClick={() => openExternal(docsUrl)}>
            API docs
            <ExternalLink className="w-3.5 h-3.5" />
          </Button>
        </div>
        <div className="flex gap-2">
          <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="Key name (e.g. Team bot)" />
          <Button
            variant="primary"
            size="md"
            disabled={!keyName.trim()}
            onClick={async () => {
              try {
                const res = await api.createApiToken(keyName.trim(), "reports:read reports:write");
                setCreatedKey(res.plaintext);
                setKeyName("");
              } catch (e) {
                fail(e);
              }
            }}
          >
            Generate
          </Button>
        </div>
        {createdKey && (
          <div className="rounded-[9px] p-3 bg-[var(--accent-soft)] space-y-1.5 text-[12px]">
            <div className="font-medium text-[var(--accent-primary)]">Copy this key now. It won&apos;t be shown again:</div>
            <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] break-all">
              <span>{createdKey}</span>
              <CopyButton text={createdKey} label="Copy key" />
            </div>
          </div>
        )}
        <div className="text-[11.5px] font-mono p-2.5 rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)] space-y-0.5">
          <div>Base URL: {apiBase}</div>
          <div>MCP: {window.location.origin}/mcp (submit_bug_report, submit_feature_request…)</div>
        </div>
      </section>

      {/* Webhook */}
      {isOwner && settings && (
        <section className="space-y-2">
          <div>
            <div className="orbit-section-header text-[var(--text-tertiary)]">Webhook</div>
            <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
              Orbit posts here when a report is created, changes stage or owners, is edited or deleted.
            </p>
          </div>
          <div className="flex gap-2">
            <Input
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://your-service.example.com/orbit"
              inputMode="url"
            />
            <Button variant="primary" size="md" onClick={() => void saveWebhook()}>
              Save
            </Button>
          </div>
          {settings.webhookSecret && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] bg-[var(--bg-hover)]">
              <span className="min-w-0 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <Badge tone="neutral" pill={false}>
                  Secret
                </Badge>
                <span className="font-mono text-[11.5px] truncate">{settings.webhookSecret.slice(0, 6)}••••••••</span>
              </span>
              <span className="flex items-center gap-1 shrink-0">
                <CopyButton text={settings.webhookSecret} label="Copy secret" />
                <Button size="icon" variant="subtle" aria-label="Make a new secret" title="Make a new secret" onClick={() => void saveWebhook(true)}>
                  <RotateCcw className="w-3.5 h-3.5" />
                </Button>
              </span>
            </div>
          )}
          <p className="orbit-meta text-[var(--text-tertiary)]">
            Each call is signed: header X-Orbit-Signature is sha256= plus the HMAC-SHA256 of the raw body with the secret.
          </p>
          {webhookStatus && <p className="orbit-meta text-[var(--text-secondary)]">{webhookStatus}</p>}
        </section>
      )}
    </div>
  );
}
