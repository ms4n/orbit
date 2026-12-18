import { useState } from "react";
import { TEAM_BOARD_MODES, type ReportTeam, type ReportUser, type TeamBoardMode } from "@orbit/shared";
import { Badge, Button, Input, Segmented, Select, cn } from "./ui";
import { Check, ChevronDown, Globe, Lock, Pencil, Plus, Trash2, UserPlus, Users, X } from "./ui/Icon";
import { OwnerStack, initials } from "../views/ReportBoardView";
import { PALETTE, cssColor, nextProjectColor } from "../lib/colors";
import { BOARD_MODE_LABELS, isValidSlug, previewSlug } from "../lib/teams";
import { TeamDot } from "./TeamSwitcher";

const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" };

export interface TeamDraft {
  name: string;
  slug: string;
  boardMode: TeamBoardMode;
  isPublic: boolean;
  color: string;
  members: string[];
  leads: string[];
}

/**
 * Settings, Teams: collapsible team management cards showing members, team
 * leads, inline add/move/remove actions, and an optional super-admin People
 * directory showing which teams every Orbit user belongs to.
 */
export function TeamsSection({
  teams,
  users,
  counts,
  isAdmin,
  leadTeamIds = [],
  onCreate,
  onUpdate,
  onMoveMember,
  onDelete,
  error,
}: {
  teams: ReportTeam[];
  users: ReportUser[];
  /** Items tagged with each team. */
  counts: Map<string, number>;
  isAdmin: boolean;
  /** Teams the current user is a lead/admin of (can edit that team & manage its members). */
  leadTeamIds?: string[];
  onCreate: (draft: TeamDraft, done: () => void) => void;
  onUpdate: (id: string, draft: Partial<TeamDraft>, done: () => void) => void;
  /** Transfers a member from one team to another (removes from source, adds to destination). */
  onMoveMember?: (email: string, fromTeamId: string, toTeamId: string) => void;
  onDelete: (id: string) => void;
  error: string | null;
}) {
  /** The team being edited, "new" while adding one, or null. */
  const [editing, setEditing] = useState<string | null>(null);
  /** Collapsible expanded team cards (by team id). */
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** Super-admin collapsible "People & teams" overview. */
  const [peopleOpen, setPeopleOpen] = useState(false);

  const canManageTeam = (teamId: string) => isAdmin || leadTeamIds.includes(teamId);
  const userByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));
  const teamsForEmail = (email: string) => teams.filter((t) => t.members.includes(email.toLowerCase()));

  return (
    <section className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="orbit-section-header text-[var(--text-tertiary)]">Teams</div>
          <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
            Tap any team to view or manage its members. Team leads can manage their own team; super admins manage all teams and
            public visibility. Members can belong to multiple teams.
          </p>
        </div>
        {/* Adding a team sits beside its heading, in reach before the list. */}
        {isAdmin && editing !== "new" && (
          <Button
            variant="subtle"
            size="sm"
            className="shrink-0 max-md:h-9 max-md:px-3 max-md:text-[13.5px] max-md:rounded-full"
            onClick={() => {
              setExpandedId(null);
              setEditing("new");
            }}
          >
            <Plus style={ICON_SM} strokeWidth={1.75} />
            New team
          </Button>
        )}
      </div>

      <div className="space-y-2">
        {teams.map((t) => {
          const canManage = canManageTeam(t.id);
          const leads = t.leads ?? [];
          const expanded = expandedId === t.id;
          const availableToAdd = users.filter((u) => !t.members.includes(u.email.toLowerCase()));
          const movableTargets = teams.filter((other) => other.id !== t.id && canManageTeam(other.id));

          if (editing === t.id) {
            return (
              <TeamEditor
                key={t.id}
                initial={{
                  name: t.name,
                  slug: t.slug,
                  boardMode: t.boardMode,
                  isPublic: t.isPublic,
                  color: t.color,
                  members: t.members,
                  leads,
                }}
                users={users}
                existing
                canTogglePublic={isAdmin}
                onCancel={() => setEditing(null)}
                onSave={(draft) => {
                  const patch: Partial<TeamDraft> = isAdmin
                    ? draft
                    : {
                        name: draft.name,
                        slug: draft.slug,
                        boardMode: draft.boardMode,
                        color: draft.color,
                        members: draft.members,
                        leads: draft.leads,
                      };
                  onUpdate(t.id, patch, () => setEditing(null));
                }}
                onDelete={
                  isAdmin
                    ? () => {
                        onDelete(t.id);
                        setEditing(null);
                      }
                    : undefined
                }
              />
            );
          }

          return (
            <div
              key={t.id}
              className="rounded-[10px] max-md:rounded-[12px] border border-[var(--border-hairline)] overflow-hidden bg-[var(--bg-surface)]"
            >
              <div className="flex items-center gap-2 px-3 py-2 max-md:py-2.5 max-md:pr-1.5 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => setExpandedId((cur) => (cur === t.id ? null : t.id))}
                  aria-expanded={expanded}
                  className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                >
                  <ChevronDown
                    aria-hidden
                    style={ICON_SM}
                    strokeWidth={1.75}
                    className={cn(
                      "shrink-0 text-[var(--text-tertiary)] transition-transform duration-150",
                      !expanded && "-rotate-90"
                    )}
                  />
                  <TeamDot color={t.color} />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium truncate max-md:text-[14px]">{t.name}</span>
                      <span className="max-sm:hidden shrink-0 font-mono text-[11px] text-[var(--text-tertiary)]">/{t.slug}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
                      <span>{BOARD_MODE_LABELS[t.boardMode]?.label ?? t.boardMode}</span>
                      <span aria-hidden>·</span>
                      <span className="tabular-nums">
                        {t.members.length} {t.members.length === 1 ? "member" : "members"}
                      </span>
                      <span className="max-sm:hidden" aria-hidden>·</span>
                      <span className="max-sm:hidden tabular-nums" title="Items tagged with this team">
                        {counts.get(t.id) ?? 0} items
                      </span>
                    </span>
                  </span>
                </button>
                {t.isPublic ? (
                  <Badge tone="accent" title="Other teams can read and comment; shown on the public board">
                    <Globe style={ICON_SM} strokeWidth={1.75} aria-hidden />
                    Public
                  </Badge>
                ) : (
                  <Badge tone="neutral" title="Only its members (and super admins) see its items">
                    <Lock style={ICON_SM} strokeWidth={1.75} aria-hidden />
                    Private
                  </Badge>
                )}
                <span className="max-sm:hidden inline-flex items-center gap-1.5 text-[var(--text-tertiary)]">
                  <OwnerStack owners={t.members} users={users} size={18} />
                </span>
                {canManage && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="shrink-0 max-md:h-10 max-md:w-10"
                    aria-label={`Edit ${t.name}`}
                    title="Edit team settings"
                    onClick={() => setEditing(t.id)}
                  >
                    <Pencil style={ICON_SM} strokeWidth={1.75} />
                  </Button>
                )}
              </div>

              {expanded && (
                <div className="border-t border-[var(--border-hairline)] px-3 py-2.5 space-y-2.5 bg-[var(--bg-canvas)]/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="orbit-meta font-medium text-[var(--text-tertiary)]">
                      Members ({t.members.length}){leads.length > 0 ? ` · ${leads.length} ${leads.length === 1 ? "lead" : "leads"}` : ""}
                    </span>
                    {canManage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[12px]"
                        onClick={() => setEditing(t.id)}
                      >
                        <Pencil style={ICON_SM} strokeWidth={1.75} />
                        Team settings
                      </Button>
                    )}
                  </div>

                  {t.members.length === 0 ? (
                    <p className="orbit-meta text-[var(--text-tertiary)] py-1">No members in this team yet.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {t.members.map((email) => {
                        const emailLower = email.toLowerCase();
                        const user = userByEmail.get(emailLower) ?? { email };
                        const isLead = leads.includes(emailLower);
                        const otherTeams = isAdmin
                          ? teamsForEmail(emailLower).filter((ot) => ot.id !== t.id)
                          : [];

                        return (
                          <div
                            key={email}
                            className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1.5 px-2.5 py-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12.5px]"
                          >
                            <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10px] font-semibold">
                              {initials(user)}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-medium truncate max-md:text-[13.5px]">
                                  {user.name || email.split("@")[0]}
                                </span>
                                {isLead && (
                                  <Badge tone="accent" className="shrink-0">
                                    Lead
                                  </Badge>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
                                <span className="truncate">{email}</span>
                                {otherTeams.length > 0 && (
                                  <span className="inline-flex items-center gap-1">
                                    <span>· also in</span>
                                    {otherTeams.map((ot) => (
                                      <span key={ot.id} className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                                        <TeamDot color={ot.color} className="w-1.5 h-1.5" />
                                        {ot.name}
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </div>
                            </div>

                            {canManage && (
                              <div className="flex items-center gap-1.5 max-sm:w-full max-sm:pt-1 max-sm:border-t max-sm:border-[var(--border-hairline)]">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isLead ? "subtle" : "ghost"}
                                  className="h-7 max-md:h-8 px-2 text-[11.5px] shrink-0"
                                  title={isLead ? "Demote to member" : "Promote to team lead"}
                                  onClick={() => {
                                    const nextLeads = isLead
                                      ? leads.filter((e) => e !== emailLower)
                                      : [...leads, emailLower];
                                    onUpdate(t.id, { leads: nextLeads }, () => {});
                                  }}
                                >
                                  {isLead ? "Remove lead" : "Make lead"}
                                </Button>

                                {onMoveMember && movableTargets.length > 0 && (
                                  <Select
                                    aria-label={`Move ${user.name || email} to another team`}
                                    value=""
                                    onChange={(e) => {
                                      const toTeamId = e.target.value;
                                      if (toTeamId) onMoveMember(emailLower, t.id, toTeamId);
                                    }}
                                    className="!h-7 max-md:!h-8 !w-auto max-w-[130px] !text-[11.5px] !py-0 !px-2 !pr-6"
                                  >
                                    <option value="">Move to…</option>
                                    {movableTargets.map((target) => (
                                      <option key={target.id} value={target.id}>
                                        {target.name}
                                      </option>
                                    ))}
                                  </Select>
                                )}

                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="shrink-0 h-7 w-7 max-md:h-8 max-md:w-8 max-sm:ml-auto text-[var(--text-tertiary)] hover:text-[var(--p1-urgent)]"
                                  aria-label={`Remove ${user.name || email} from ${t.name}`}
                                  title="Remove from team"
                                  onClick={() => {
                                    const nextMembers = t.members.filter((e) => e !== emailLower);
                                    const nextLeads = leads.filter((e) => e !== emailLower);
                                    onUpdate(t.id, { members: nextMembers, leads: nextLeads }, () => {});
                                  }}
                                >
                                  <X style={ICON_SM} strokeWidth={1.75} />
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {canManage && availableToAdd.length > 0 && (
                    <div className="flex items-center gap-2 pt-0.5">
                      <UserPlus style={ICON_SM} strokeWidth={1.75} className="shrink-0 text-[var(--text-tertiary)]" />
                      <Select
                        aria-label={`Add member to ${t.name}`}
                        value=""
                        onChange={(e) => {
                          const email = e.target.value;
                          if (email) onUpdate(t.id, { members: [...t.members, email] }, () => {});
                        }}
                        className="flex-1 md:!h-8 md:!text-[12.5px] max-md:!h-10"
                      >
                        <option value="">Add member to {t.name}…</option>
                        {availableToAdd.map((u) => (
                          <option key={u.email} value={u.email.toLowerCase()}>
                            {u.name ? `${u.name} (${u.email})` : u.email}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {teams.length === 0 && (
          <p className="orbit-meta text-[var(--text-tertiary)] px-1">No teams yet: everyone shares one board.</p>
        )}
      </div>

      {isAdmin && editing === "new" && (
        <TeamEditor
          initial={{
            name: "",
            slug: "",
            boardMode: "general",
            isPublic: false,
            color: nextProjectColor(teams.map((t) => t.color)),
            members: [],
            leads: [],
          }}
          users={users}
          canTogglePublic={isAdmin}
          onCancel={() => setEditing(null)}
          onSave={(draft) => onCreate(draft, () => setEditing(null))}
        />
      )}

      {/* Super-admin collapsible People directory: see who is in which team(s) at a glance */}
      {isAdmin && teams.length > 0 && users.length > 0 && (
        <div className="rounded-[10px] max-md:rounded-[12px] border border-[var(--border-hairline)] overflow-hidden">
          <button
            type="button"
            onClick={() => setPeopleOpen((v) => !v)}
            aria-expanded={peopleOpen}
            className="w-full flex items-center gap-2 px-3 py-2 max-md:py-2.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ChevronDown
              aria-hidden
              style={ICON_SM}
              strokeWidth={1.75}
              className={cn(
                "shrink-0 text-[var(--text-tertiary)] transition-transform duration-150",
                !peopleOpen && "-rotate-90"
              )}
            />
            <Users style={ICON_SM} strokeWidth={1.75} className="shrink-0 text-[var(--text-secondary)]" />
            <span className="font-medium flex-1 max-md:text-[13.5px]">People &amp; team memberships</span>
            <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{users.length}</span>
          </button>
          {peopleOpen && (
            <div className="border-t border-[var(--border-hairline)] px-3 py-2.5 space-y-1.5 bg-[var(--bg-canvas)]/40">
              {users.map((u) => {
                const emailLower = u.email.toLowerCase();
                const memberTeams = teamsForEmail(emailLower);
                const addableTeams = teams.filter((t) => !t.members.includes(emailLower));
                return (
                  <div
                    key={u.email}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1.5 px-2.5 py-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12.5px]"
                  >
                    <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10px] font-semibold">
                      {initials(u)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate max-md:text-[13.5px]">{u.name || u.email.split("@")[0]}</div>
                      <div className="orbit-meta text-[var(--text-tertiary)] truncate">{u.email}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {memberTeams.length === 0 ? (
                          <span className="orbit-meta text-[var(--text-tertiary)]">No team</span>
                        ) : (
                          memberTeams.map((mt) => {
                            const isLead = (mt.leads ?? []).includes(emailLower);
                            return (
                              <span
                                key={mt.id}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--bg-hover)] text-[11px] text-[var(--text-primary)]"
                              >
                                <TeamDot color={mt.color} className="w-1.5 h-1.5" />
                                <span>{mt.name}</span>
                                {isLead && <span className="text-[var(--accent-primary)] font-semibold">· Lead</span>}
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                    {addableTeams.length > 0 && (
                      <Select
                        aria-label={`Add ${u.name || u.email} to a team`}
                        value=""
                        onChange={(e) => {
                          const tid = e.target.value;
                          const target = teams.find((t) => t.id === tid);
                          if (target) onUpdate(target.id, { members: [...target.members, emailLower] }, () => {});
                        }}
                        className="!h-7 max-md:!h-8 !w-auto max-w-[140px] !text-[11.5px] !py-0 !px-2 !pr-6"
                      >
                        <option value="">+ Add team…</option>
                        {addableTeams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">
          {error}
        </p>
      )}
    </section>
  );
}

/** Create or edit one team: name, slug, board mode, public, colour, members and leads. */
function TeamEditor({
  initial,
  users,
  existing = false,
  canTogglePublic = true,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: TeamDraft;
  users: ReportUser[];
  existing?: boolean;
  canTogglePublic?: boolean;
  onSave: (draft: TeamDraft) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  /** Null while the slug follows the name; set once it is typed by hand. */
  const [customSlug, setCustomSlug] = useState<string | null>(existing ? initial.slug : null);
  const [boardMode, setBoardMode] = useState<TeamBoardMode>(initial.boardMode);
  const [isPublic, setIsPublic] = useState(initial.isPublic);
  const [color, setColor] = useState(initial.color);
  const [members, setMembers] = useState<string[]>(initial.members);
  const [leads, setLeads] = useState<string[]>(initial.leads);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const slug = customSlug ?? previewSlug(name);
  const slugOk = isValidSlug(slug);
  const canSave = name.trim().length > 0 && slugOk;
  // People who have since left Orbit stay listed, so they can be taken off.
  const people: ReportUser[] = [...users, ...members.filter((e) => !users.some((u) => u.email === e)).map((email) => ({ email }))];

  return (
    <form
      className="rounded-[10px] border border-[var(--border-strong)] p-3 space-y-3 text-[12.5px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave({ name: name.trim(), slug, boardMode, isPublic, color, members, leads });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Name</span>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Marketing" maxLength={80} className="max-md:h-10" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Slug (link and AI name)</span>
          <Input
            value={slug}
            onChange={(e) => setCustomSlug(e.target.value.toLowerCase())}
            placeholder="marketing"
            maxLength={64}
            aria-invalid={!slugOk}
            className={cn("font-mono max-md:h-10", !slugOk && "!border-[var(--p1-urgent)]")}
          />
          <span className={cn("orbit-meta", slugOk ? "text-[var(--text-tertiary)]" : "text-[var(--p1-urgent)]")}>
            {slugOk ? `/board?team=${slug}` : "Lowercase letters, numbers and single hyphens only."}
          </span>
        </label>
      </div>

      <div className="space-y-1">
        <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Board</span>
        <Segmented<TeamBoardMode>
          size="compact"
          value={boardMode}
          onChange={setBoardMode}
          label="Board mode"
          options={TEAM_BOARD_MODES.map((m) => ({ value: m, label: BOARD_MODE_LABELS[m].label }))}
        />
        <p className="orbit-meta text-[var(--text-tertiary)]">{BOARD_MODE_LABELS[boardMode].hint}</p>
      </div>

      {canTogglePublic && (
        <label className="flex items-start gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className="mt-0.5 accent-[var(--accent-primary)] w-4 h-4 cursor-pointer"
          />
          <span>
            <span className="font-medium inline-flex items-center gap-1.5">
              <Globe style={ICON_SM} strokeWidth={1.75} aria-hidden />
              Public team
            </span>
            <span className="block orbit-meta text-[var(--text-tertiary)] mt-0.5">
              People in other teams can open its items, read them and comment, but not edit them. Its items also show on the
              public board at /board?team={slugOk ? slug : "slug"}. Items marked hidden stay private, and owners, reporters and
              emails are never shown publicly.
            </span>
          </span>
        </label>
      )}

      <div className="space-y-1">
        <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Colour</span>
        <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-1.5">
          {PALETTE.map((c) => {
            const on = cssColor(color) === cssColor(c.light);
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={c.label}
                title={c.label}
                onClick={() => setColor(c.light)}
                className={cn(
                  "w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer ring-offset-2 ring-offset-[var(--bg-surface)]",
                  on && "ring-2 ring-[var(--text-primary)]"
                )}
                style={{ backgroundColor: cssColor(c.light) }}
              >
                {on && <Check className="text-white" style={ICON_SM} strokeWidth={1.75} />}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1">
        <span className="orbit-meta text-[var(--text-tertiary)] font-medium">
          Members <span className="tabular-nums">{members.length}</span>
          {leads.length > 0 && <span className="tabular-nums"> · {leads.length} lead</span>}
        </span>
        <div className="max-h-[220px] overflow-y-auto overscroll-contain rounded-[8px] border border-[var(--border-hairline)] p-1">
          {people.map((u) => {
            const emailLower = u.email.toLowerCase();
            const on = members.includes(emailLower);
            const isLead = leads.includes(emailLower);
            return (
              <div key={u.email} className="flex items-center gap-1">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  onClick={() => {
                    if (on) {
                      setMembers((cur) => cur.filter((e) => e !== emailLower));
                      setLeads((cur) => cur.filter((e) => e !== emailLower));
                    } else {
                      setMembers((cur) => [...cur, emailLower]);
                    }
                  }}
                  className="o2-row flex-1 min-w-0"
                >
                  <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10px] font-semibold">
                    {initials(u)}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{u.name || u.email.split("@")[0]}</span>
                    <span className="block truncate orbit-meta text-[var(--text-tertiary)]">{u.email}</span>
                  </span>
                  {on && <Check className="text-[var(--focus-ring)]" style={{ width: "var(--icon-md)", height: "var(--icon-md)" }} strokeWidth={1.75} />}
                </button>
                {on && (
                  <Button
                    type="button"
                    size="sm"
                    variant={isLead ? "subtle" : "ghost"}
                    className="h-7 px-2 text-[11px] shrink-0"
                    onClick={() =>
                      setLeads((cur) => (cur.includes(emailLower) ? cur.filter((e) => e !== emailLower) : [...cur, emailLower]))
                    }
                  >
                    {isLead ? "Lead" : "+ Lead"}
                  </Button>
                )}
              </div>
            );
          })}
          {people.length === 0 && <p className="px-2 py-1.5 orbit-meta text-[var(--text-tertiary)]">No Orbit users yet.</p>}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 [&_button]:max-md:h-10 [&_button]:max-md:px-3.5 [&_button]:max-md:text-[13.5px]">
        <div>
          {onDelete &&
            (confirmDelete ? (
              <Button type="button" variant="danger" size="sm" onClick={onDelete} onBlur={() => setConfirmDelete(false)} autoFocus>
                Delete team (items stay)
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} aria-label="Delete team">
                <Trash2 style={ICON_SM} strokeWidth={1.75} />
                Delete
              </Button>
            ))}
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={!canSave}>
            {existing ? "Save" : "Add team"}
          </Button>
        </div>
      </div>
    </form>
  );
}
