import { useState } from "react";
import { TEAM_BOARD_MODES, type ReportTeam, type ReportUser, type TeamBoardMode } from "@orbit/shared";
import { Badge, Button, Input, Segmented, cn } from "./ui";
import { Check, Globe, Lock, Pencil, Plus, Trash2 } from "./ui/Icon";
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
}

/**
 * Settings, Teams: every visible team with its slug, board mode, public
 * switch and members. Super admins add and edit them; everyone else reads.
 */
export function TeamsSection({
  teams,
  users,
  counts,
  isAdmin,
  onCreate,
  onUpdate,
  onDelete,
  error,
}: {
  teams: ReportTeam[];
  users: ReportUser[];
  /** Items tagged with each team. */
  counts: Map<string, number>;
  isAdmin: boolean;
  onCreate: (draft: TeamDraft, done: () => void) => void;
  onUpdate: (id: string, draft: Partial<TeamDraft>, done: () => void) => void;
  onDelete: (id: string) => void;
  error: string | null;
}) {
  /** The team being edited, "new" while adding one, or null. */
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <section className="space-y-2">
      <div>
        <div className="orbit-section-header text-[var(--text-tertiary)]">Teams</div>
        <p className="orbit-meta text-[var(--text-tertiary)] mt-0.5">
          Each team is a workspace with its own board. Engineering boards hold bugs and features, General boards hold work
          items, All holds every type. Only super admins add teams and pick who is in them.
        </p>
      </div>
      <div className="space-y-1.5">
        {teams.map((t) =>
          editing === t.id ? (
            <TeamEditor
              key={t.id}
              initial={{ name: t.name, slug: t.slug, boardMode: t.boardMode, isPublic: t.isPublic, color: t.color, members: t.members }}
              users={users}
              existing
              onCancel={() => setEditing(null)}
              onSave={(draft) => onUpdate(t.id, draft, () => setEditing(null))}
              onDelete={() => {
                onDelete(t.id);
                setEditing(null);
              }}
            />
          ) : (
            <div key={t.id} className="flex items-center gap-2 px-3 py-2 rounded-[8px] border border-[var(--border-hairline)] text-[12.5px]">
              <TeamDot color={t.color} />
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="font-medium truncate">{t.name}</span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--text-tertiary)]">/{t.slug}</span>
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
                  <span>{BOARD_MODE_LABELS[t.boardMode]?.label ?? t.boardMode}</span>
                  <span aria-hidden>·</span>
                  <span className="tabular-nums" title="Items tagged with this team">
                    {counts.get(t.id) ?? 0} items
                  </span>
                </span>
              </span>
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
                <span className="orbit-meta tabular-nums">{t.members.length}</span>
              </span>
              {isAdmin && (
                <Button size="icon" variant="ghost" aria-label={`Edit ${t.name}`} title="Edit team" onClick={() => setEditing(t.id)}>
                  <Pencil style={ICON_SM} strokeWidth={1.75} />
                </Button>
              )}
            </div>
          )
        )}
        {teams.length === 0 && <p className="orbit-meta text-[var(--text-tertiary)] px-1">No teams yet: everyone shares one board.</p>}
      </div>
      {isAdmin &&
        (editing === "new" ? (
          <TeamEditor
            initial={{
              name: "",
              slug: "",
              boardMode: "general",
              isPublic: false,
              color: nextProjectColor(teams.map((t) => t.color)),
              members: [],
            }}
            users={users}
            onCancel={() => setEditing(null)}
            onSave={(draft) => onCreate(draft, () => setEditing(null))}
          />
        ) : (
          <Button variant="subtle" size="md" onClick={() => setEditing("new")}>
            <Plus style={ICON_SM} strokeWidth={1.75} />
            New team
          </Button>
        ))}
      {error && (
        <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">
          {error}
        </p>
      )}
    </section>
  );
}

/** Create or edit one team: name, slug, board mode, public, colour and members. */
function TeamEditor({
  initial,
  users,
  existing = false,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: TeamDraft;
  users: ReportUser[];
  existing?: boolean;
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
        if (canSave) onSave({ name: name.trim(), slug, boardMode, isPublic, color, members });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Name</span>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Marketing" maxLength={80} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="orbit-meta text-[var(--text-tertiary)] font-medium">Slug (link and AI name)</span>
          <Input
            value={slug}
            onChange={(e) => setCustomSlug(e.target.value.toLowerCase())}
            placeholder="marketing"
            maxLength={64}
            aria-invalid={!slugOk}
            className={cn("font-mono", !slugOk && "!border-[var(--p1-urgent)]")}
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
        </span>
        <div className="max-h-[200px] overflow-y-auto overscroll-contain rounded-[8px] border border-[var(--border-hairline)] p-1">
          {people.map((u) => {
            const on = members.includes(u.email);
            return (
              <button
                key={u.email}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => setMembers((cur) => (cur.includes(u.email) ? cur.filter((e) => e !== u.email) : [...cur, u.email]))}
                className="o2-row"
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
            );
          })}
          {people.length === 0 && <p className="px-2 py-1.5 orbit-meta text-[var(--text-tertiary)]">No Orbit users yet.</p>}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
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
