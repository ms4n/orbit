import { useEffect, useState } from "react";
import { reportProjectIds, reportTeamIds, type ReportSettings } from "@orbit/shared";
import { Badge, Button, Input, ProjectDot, Select, Switch, VisibilityIcon, cn } from "./ui";
import { Check, Copy, ExternalLink, MoreHorizontal, RotateCcw } from "./ui/Icon";
import { ProjectMenu } from "./ProjectMenu";
import { TeamsSection } from "./TeamSettings";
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
      {done ? <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Copy className="w-3.5 h-3.5" />}
    </Button>
  );
}

/**
 * Settings for the team boards (Orbit 2.0): teams (super admins manage them),
 * projects and their teams (and which are public), the public board link, an
 * API key for the team's own service, and the webhook (super admins only).
 */
export function ReportsSettings() {
  const { projects, teams, users, reports, viewer, createProject, updateProject, deleteProject, createTeam, updateTeam, deleteTeam } =
    useReports();
  const [newName, setNewName] = useState("");
  /** The new project's team: "" for shared. */
  const [newProjectTeam, setNewProjectTeam] = useState<string | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [settings, setSettings] = useState<ReportSettings | null>(null);
  /** The settings endpoint answered: only super admins (and the owner) can read it. */
  const [settingsAccess, setSettingsAccess] = useState(false);
  const isOwner = settingsAccess || !!viewer?.isSuperAdmin;
  const myTeamIds = viewer?.teamIds ?? [];
  const leadTeamIds = viewer?.leadTeamIds ?? [];
  /** A non-admin moves only shared projects and their own team's. */
  const canEditProject = (teamId: string | null | undefined) => isOwner || !teamId || myTeamIds.includes(teamId);
  const defaultProjectTeam = newProjectTeam ?? (isOwner ? "" : (myTeamIds.find((id) => teams.some((t) => t.id === id)) ?? ""));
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
        setSettingsAccess(true);
      })
      .catch(() => setSettingsAccess(false));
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
      { name, color: nextProjectColor(projects.map((p) => p.color)), teamId: defaultProjectTeam || null },
      { onSuccess: () => setNewName(""), onError: fail }
    );
  };

  const failTeam = (e: unknown) => setTeamError(e instanceof Error ? e.message : "Something went wrong.");
  const teamCounts = new Map(teams.map((t) => [t.id, reports.filter((r) => reportTeamIds(r).includes(t.id)).length]));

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
    <div className="space-y-6 md:space-y-5 md:max-h-[60vh] md:overflow-y-auto md:-mx-1 md:px-1">
      {/* Teams: collapsible team management cards (super admins manage all, team leads manage their own) */}
      {(isOwner || teams.length > 0) && (
        <TeamsSection
          teams={teams}
          users={users}
          counts={teamCounts}
          isAdmin={isOwner}
          leadTeamIds={leadTeamIds}
          error={teamError}
          onCreate={(draft, done) => {
            setTeamError(null);
            createTeam.mutate(draft, { onSuccess: done, onError: failTeam });
          }}
          onUpdate={(id, draft, done) => {
            setTeamError(null);
            updateTeam.mutate({ id, data: draft }, { onSuccess: done, onError: failTeam });
          }}
          onMoveMember={(email, fromTeamId, toTeamId) => {
            setTeamError(null);
            const from = teams.find((t) => t.id === fromTeamId);
            const to = teams.find((t) => t.id === toTeamId);
            if (!from || !to) return;
            const nextFromMembers = from.members.filter((m) => m !== email);
            const nextFromLeads = (from.leads ?? []).filter((m) => m !== email);
            const nextToMembers = to.members.includes(email) ? to.members : [...to.members, email];
            // Add to target first so the member never briefly loses access, then remove from source.
            updateTeam.mutate(
              { id: to.id, data: { members: nextToMembers } },
              {
                onSuccess: () => {
                  updateTeam.mutate(
                    { id: from.id, data: { members: nextFromMembers, leads: nextFromLeads } },
                    { onError: failTeam }
                  );
                },
                onError: failTeam,
              }
            );
          }}
          onDelete={(id) => deleteTeam.mutate(id, { onError: failTeam })}
        />
      )}

      {/* Projects */}
      <section className="space-y-2">
        <div>
          <div className="orbit-section-header text-[var(--text-tertiary)]">Projects</div>
          <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
            What items belong to, each in one team or shared by all. Separate from your own task projects. Public ones show on
            In the Works, your public board.
          </p>
        </div>
        <div className="space-y-1.5 max-md:space-y-2">
          {projects.map((p) => {
            const count = reports.filter((r) => reportProjectIds(r).includes(p.id)).length;
            return (
              // Wide screens: one line. Phones: name, count and menu, then the team and Public controls on a line of their own.
              <div
                key={p.id}
                className="flex flex-wrap md:flex-nowrap items-center gap-x-2 gap-y-2 px-3 py-2 max-md:pt-1.5 max-md:pb-2.5 max-md:pr-1.5 rounded-[8px] max-md:rounded-[12px] border border-[var(--border-hairline)] text-[12.5px]"
              >
                <ProjectDot color={p.color} />
                <span className="font-medium flex-1 min-w-0 truncate max-md:text-[14px]">{p.name}</span>
                <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums" title="Items in this project">
                  {count}
                  <span className="md:hidden"> {count === 1 ? "item" : "items"}</span>
                </span>
                <div className={cn("flex items-center gap-2 md:contents", teams.length > 0 && "max-md:order-last max-md:basis-full")}>
                  {teams.length > 0 && (
                    <Select
                      aria-label={`${p.name} team`}
                      title={canEditProject(p.teamId) ? "Which team owns this project" : "Only its team or a super admin can move it"}
                      value={p.teamId ?? ""}
                      disabled={!canEditProject(p.teamId)}
                      onChange={(e) => updateProject.mutate({ id: p.id, data: { teamId: e.target.value || null } }, { onError: fail })}
                      className="md:!h-7 md:!w-auto md:max-w-[140px] md:!text-[12px] max-md:!h-10 max-md:flex-1 max-md:min-w-0 max-md:!rounded-[9px]"
                    >
                      <option value="">Shared / No team</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.isPublic}
                    aria-label={`Show ${p.name} on In the Works`}
                    disabled={!isOwner}
                    title={isOwner ? "Show this project's reports on In the Works, your public board" : "Only the Orbit owner can change this"}
                    onClick={() => updateProject.mutate({ id: p.id, data: { isPublic: !p.isPublic } }, { onError: fail })}
                    className={cn(
                      "shrink-0 inline-flex items-center gap-1.5 h-7 px-1.5 max-md:h-10 max-md:px-2.5 rounded-[7px] max-md:rounded-[9px] orbit-meta select-none touch-manipulation",
                      "hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] max-md:bg-[var(--bg-hover)]",
                      isOwner ? "cursor-pointer text-[var(--text-secondary)]" : "text-[var(--text-tertiary)] opacity-70"
                    )}
                  >
                    <VisibilityIcon isPublic={p.isPublic} size="sm" />
                    Public
                    <Switch on={p.isPublic} />
                  </button>
                </div>
                <ProjectMenu
                  project={p}
                  open={menuFor === p.id}
                  onOpenChange={(o) => setMenuFor(o ? p.id : null)}
                  onUpdate={(data) => updateProject.mutate({ id: p.id, data }, { onError: fail })}
                  onDelete={() => deleteProject.mutate(p.id, { onError: fail })}
                  deleteNote="Its reports stay, without a project."
                  align="end"
                >
                  <Button size="icon" variant="ghost" className="shrink-0 max-md:h-10 max-md:w-10" aria-label={`Edit ${p.name}`}>
                    <MoreHorizontal className="w-3.5 h-3.5 max-md:w-4 max-md:h-4" />
                  </Button>
                </ProjectMenu>
              </div>
            );
          })}
        </div>
        {/* Phones: the name gets the full width; its team and Add go on the line below. */}
        <div className="flex flex-wrap md:flex-nowrap items-center gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addProject();
            }}
            aria-label="New project name"
            placeholder="New project, e.g. Storefront"
            enterKeyHint="done"
            className={cn("md:flex-1 md:min-w-0 max-md:h-10 max-md:rounded-[9px]", teams.length > 0 ? "max-md:basis-full" : "flex-1 min-w-0")}
          />
          {teams.length > 0 && (
            <Select
              aria-label="New project's team"
              value={defaultProjectTeam}
              onChange={(e) => setNewProjectTeam(e.target.value)}
              className="md:!w-auto md:max-w-[150px] md:shrink-0 max-md:!h-10 max-md:flex-1 max-md:min-w-0 max-md:!rounded-[9px]"
            >
              <option value="">Shared / No team</option>
              {teams
                .filter((t) => isOwner || myTeamIds.includes(t.id))
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </Select>
          )}
          <Button variant="primary" size="md" className="shrink-0 justify-center max-md:h-10 max-md:px-5" onClick={addProject} disabled={!newName.trim()}>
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
          Read-only, anyone with the link. Shows public projects and public teams only (add ?team=&lt;slug&gt; for one
          team). Owners, reporters and email addresses are never shown, and any item can be hidden from its panel.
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
