import { useState, type ReactNode } from "react";
import { motion, type Transition } from "motion/react";
import type { Label, Project } from "@orbit/shared";
import {
  Badge,
  Button,
  Checkbox,
  cn,
  FieldLabel,
  Input,
  Kbd,
  ProgressiveBlurBackdrop,
  ProgressRing,
  ProjectDot,
  SectionHeader,
  Select,
  StickyBlurHeader,
  TaskSheet,
  Textarea,
} from "../components/ui";
import { Calendar, Check, ChevronRight, Clock, Flag, Inbox, Plus, SunMedium, Trash2 } from "../components/ui/Icon";
import { LabelChips } from "../components/LabelChips";
import { NeedsInfoPill, StaleCue, TargetChip } from "../components/ReportSignals";
import { ProjectPicker } from "../components/ProjectPicker";
import { Avatar, ProfileMenu, type ProfileUser } from "../components/ProfileMenu";
import { OUTLINED_BUTTON } from "../components/Sidebar";
import * as menu from "../components/TaskContextMenu";
import { OrbitOrb, type OrbPhase } from "../features/assistant/OrbitOrb";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { INDICATOR_SPRING, PANEL_SPRING, PANEL_TRANSITION, SHEET_SPRING } from "../lib/motion";

const SWATCHES = [
  { name: "Canvas (Z0)", token: "--bg-canvas" },
  { name: "Surface (Z2)", token: "--bg-surface" },
  { name: "Accent Primary", token: "--accent-primary" },
  { name: "P1 Urgent", token: "--p1-urgent" },
  { name: "P2 High", token: "--p2-high" },
  { name: "P3 Normal", token: "--p3-normal" },
  { name: "P4 Low", token: "--p4-low" },
  { name: "Waiting", token: "--status-waiting" },
  { name: "Success", token: "--status-success" },
];

const STAMP = "2026-12-04T00:00:00.000Z";
const LABELS: Label[] = [
  { id: "l1", name: "ops", color: "#007AFF", createdAt: STAMP },
  { id: "l2", name: "hiring", color: "#AF52DE", createdAt: STAMP },
  { id: "l3", name: "budget", color: "#FF9500", createdAt: STAMP },
];
const PROJECTS: Project[] = [
  { id: "p1", name: "Engineering", color: "#34C759", icon: null, sortOrder: "a", archivedAt: null, createdAt: STAMP, updatedAt: STAMP },
  { id: "p2", name: "Leadership", color: "#FF2D55", icon: null, sortOrder: "b", archivedAt: null, createdAt: STAMP, updatedAt: STAMP },
];
const USER: ProfileUser = { email: "ada@orbit.dev", name: "Ada Lovelace" };
const noop = () => {};

const TABS: { label: string; icon: typeof Inbox; tint: PaletteKey }[] = [
  { label: "Inbox", icon: Inbox, tint: "blue" },
  { label: "Today", icon: SunMedium, tint: "orange" },
  { label: "Upcoming", icon: Calendar, tint: "red" },
  { label: "Waiting", icon: Clock, tint: "purple" },
];

const ORB_PHASES: OrbPhase[] = ["idle", "listening", "thinking"];

const SPRINGS: { name: string; transition: Transition; use: string }[] = [
  { name: "PANEL_SPRING", transition: PANEL_SPRING, use: "Desktop panels, inspector, popovers. Snappy, no overshoot (~250ms)." },
  { name: "PANEL_TRANSITION", transition: PANEL_TRANSITION, use: "PANEL_SPRING plus a 160ms fade (PANEL_FADE) for panels that also fade." },
  { name: "SHEET_SPRING", transition: SHEET_SPRING, use: "Phone sheets and drawers. Softer, no bounce (~300ms)." },
  { name: "INDICATOR_SPRING", transition: INDICATOR_SPRING, use: "Small indicators: the active tab pill, press feedback." },
];

/** The one-line rule under each pattern. */
function Rule({ children }: { children: ReactNode }) {
  return <p className="orbit-meta text-[var(--text-secondary)] px-3">{children}</p>;
}

function SpringDemo({ name, transition, use }: (typeof SPRINGS)[number]) {
  const [on, setOn] = useState(false);
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={cn(OUTLINED_BUTTON, "w-[136px] justify-center")} onClick={() => setOn((v) => !v)}>
        <span className="text-[11px] font-mono">{name}</span>
      </button>
      <div className="relative flex-1 h-6 rounded-full bg-[var(--bg-hover)]">
        <motion.span
          className="absolute top-1 left-1 w-4 h-4 rounded-full bg-[var(--focus-ring)]"
          animate={{ x: on ? 120 : 0 }}
          transition={transition}
        />
      </div>
      <span className="w-[260px] shrink-0 orbit-meta text-[var(--text-tertiary)]">{use}</span>
    </div>
  );
}

export function DesignSystemView() {
  const [checks, setChecks] = useState<Record<number, boolean>>({ 1: false, 2: false, 3: true, 4: false });
  const [tab, setTab] = useState(1);

  return (
    <TaskSheet>
      <StickyBlurHeader>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="orbit-view-title">Orbit Design System</h1>
            <p className="orbit-meta text-[var(--text-secondary)] mt-0.5">
              Airy, Pre-Liquid Glass macOS: live token &amp; primitive specimen
            </p>
          </div>
          <ProgressRing completed={3} total={8} />
        </div>
      </StickyBlurHeader>

      <div className="max-w-[760px] mx-auto px-6 space-y-8 pb-16">
        {/* Typography */}
        <section className="space-y-3">
          <SectionHeader title="Typography & Optical Hierarchy" />
          <div className="space-y-2.5 px-3">
            <div className="orbit-view-title">View Title · 26px / 32px SemiBold</div>
            <div className="orbit-section-header">Section Header · 12px / 16px SemiBold</div>
            <div className="orbit-task-title">
              Task Title · 14px / 20px Regular-Medium (never wraps past 2 lines in list view)
            </div>
            <div className="orbit-meta text-[var(--text-secondary)]">
              Task Metadata · 12px / 16px tabular-nums · 15m · Dec 12 · 2026-12-04
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Kbd>N</Kbd>
              <Kbd>⌘K</Kbd>
              <Kbd>G</Kbd>
              <Kbd>T</Kbd>
              <Kbd>Esc</Kbd>
            </div>
          </div>
        </section>

        {/* Color Swatches */}
        <section className="space-y-3">
          <SectionHeader title="Color Tokens" />
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 px-3">
            {SWATCHES.map((s) => (
              <div
                key={s.token}
                className="rounded-[9px] p-2 border border-[var(--border-hairline)] space-y-1.5"
              >
                <div
                  className="h-9 rounded-[6px] border border-[var(--border-hairline)]"
                  style={{ backgroundColor: `var(${s.token})` }}
                />
                <div className="text-[11.5px] font-medium truncate">{s.name}</div>
                <div className="text-[10.5px] font-mono text-[var(--text-tertiary)] truncate">
                  {s.token}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Checkboxes & Priority Tints */}
        <section className="space-y-3">
          <SectionHeader title="Things-Style Checkboxes (P1–P4)" />
          <div className="flex flex-wrap items-center gap-6 px-3">
            {([1, 2, 3, 4] as const).map((p) => (
              <label key={p} className="inline-flex items-center gap-2.5 cursor-pointer">
                <Checkbox
                  priority={p}
                  checked={!!checks[p]}
                  onCheckedChange={() => setChecks((c) => ({ ...c, [p]: !c[p] }))}
                />
                <span className="orbit-task-title">Priority P{p}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Buttons & Badges */}
        <section className="space-y-3">
          <SectionHeader title="Buttons & Semantic Badges" />
          <div className="flex flex-wrap items-center gap-2.5 px-3">
            <Button variant="primary" size="md">Primary Action</Button>
            <Button variant="subtle" size="md">Subtle Action</Button>
            <Button variant="ghost" size="md">Ghost Action</Button>
            <Button variant="danger" size="md">Delete</Button>
            <button type="button" className={OUTLINED_BUTTON} aria-label="Quick Capture">
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span className="text-[11px] font-medium leading-none text-[var(--text-tertiary)]">N</span>
            </button>
          </div>
          <Rule>
            Secondary actions use the outlined button (OUTLINED_BUTTON from Sidebar.tsx): hairline border, surface
            fill, border strengthens on hover. Keyboard focus is outline var(--focus-ring).
          </Rule>
          <div className="flex flex-wrap items-center gap-2 px-3 pt-1">
            <Badge tone="neutral">Neutral</Badge>
            <Badge tone="accent">Accent</Badge>
            <Badge tone="waiting">Waiting</Badge>
            <Badge tone="urgent" pill={false}>Due Tomorrow</Badge>
            <Badge tone="high">P2 High</Badge>
            <Badge tone="success">Completed</Badge>
            <span className="inline-flex items-center gap-1.5 orbit-meta text-[var(--text-secondary)]">
              <ProjectDot color="#8E8E93" /> Engineering
            </span>
          </div>
        </section>

        {/* Report signals */}
        <section className="space-y-3">
          <SectionHeader title="Report Signals" />
          <div className="flex flex-wrap items-center gap-2 px-3">
            <NeedsInfoPill />
            <TargetChip target="This week" />
            <StaleCue updatedAt="2026-11-24T00:00:00.000Z" />
          </div>
          <Rule>
            Quiet cues on report cards, In the Works and /r pages: Needs info in a warm P2 tint, Target as a hairline
            chip, Stale as an untinted whisper (internal boards only, New for 7+ days). At most one row per card.
          </Rule>
        </section>

        {/* Form Controls */}
        <section className="space-y-3">
          <SectionHeader title="Details Form Controls" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-3">
            <FieldLabel label="Scheduled Date">
              <Input type="date" defaultValue="2026-12-04" />
            </FieldLabel>
            <FieldLabel label="Status">
              <Select defaultValue="waiting">
                <option value="open">Open</option>
                <option value="waiting">Waiting</option>
                <option value="completed">Completed</option>
              </Select>
            </FieldLabel>
            <div className="sm:col-span-2">
              <FieldLabel label="Notes">
                <Textarea rows={3} placeholder="Clean borderless-until-focused notes field..." />
              </FieldLabel>
            </div>
          </div>
          <Rule>
            Select draws its own chevron (tokens.css base layer) and needs pr-7 so text never runs under it; the
            Select primitive already sets it.
          </Rule>
        </section>

        {/* Focus Ring */}
        <section className="space-y-3">
          <SectionHeader title="Focus Ring" />
          <div className="flex flex-wrap items-center gap-2.5 px-3">
            {(["--focus-ring", "--focus-ring-soft"] as const).map((token) => (
              <span key={token} className="inline-flex items-center gap-1.5 orbit-meta text-[var(--text-secondary)]">
                <span
                  className="w-4 h-4 rounded-[4px] border border-[var(--border-hairline)]"
                  style={{ backgroundColor: `var(${token})` }}
                />
                <span className="font-mono">{token}</span>
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 px-3">
            <div className="w-[200px]">
              <Input placeholder="Tab here: one inset ring" />
            </div>
            <Button variant="subtle">Outline ring</Button>
            <Checkbox priority={3} checked={false} onCheckedChange={noop} aria-label="Focus ring example" />
          </div>
          <Rule>
            macOS blue only: inputs get a single inset ring (CONTROL_BASE in Input.tsx), buttons and checkboxes get
            outline var(--focus-ring). Never black rings, never double rings. Tab through the row above.
          </Rule>
        </section>

        {/* Pills */}
        <section className="space-y-3">
          <SectionHeader title="Pills: Labels & Project" />
          <div className="flex flex-wrap items-center gap-4 px-3">
            <LabelChips
              labels={LABELS.slice(0, 2)}
              allLabels={LABELS}
              onChange={noop}
              onCreateLabel={(name) => Promise.resolve({ id: name, name, color: "#5E6676", createdAt: STAMP })}
            />
            <LabelChips labels={[]} allLabels={LABELS} onChange={noop} onCreateLabel={() => Promise.resolve(LABELS[0]!)} />
            <ProjectPicker projectId="p1" projects={PROJECTS} onChange={noop} />
          </div>
          <Rule>
            Labels are tinted 24px chips with a × and a dashed &ldquo;+ Label&rdquo; chip last; the project is an
            outlined 24px pill that opens a popover listbox.
          </Rule>
        </section>

        {/* Menus */}
        <section className="space-y-3">
          <SectionHeader title="Menus" />
          {/* Static copy of TaskContextMenu built from its own classes; data attributes fake the live states. */}
          <div className="flex items-start gap-1 px-3">
            <div className={menu.CONTENT} role="presentation">
              <div className={menu.ITEM}>
                <Check className={menu.ICON} strokeWidth={1.75} />
                <span className="flex-1">Complete</span>
              </div>
              <div className={menu.ITEM} data-highlighted="">
                <SunMedium className={menu.ICON} strokeWidth={1.75} />
                <span className="flex-1">Today</span>
              </div>
              <div className={menu.SEPARATOR} />
              <div className={menu.SUB_TRIGGER} data-state="open">
                <Flag className={menu.SUB_ICON} strokeWidth={1.75} />
                <span className="flex-1">Priority</span>
                <ChevronRight className={menu.SUB_ICON} strokeWidth={1.75} />
              </div>
              <div className={menu.SEPARATOR} />
              <div className={menu.DANGER_ITEM}>
                <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span className="flex-1">Delete</span>
              </div>
            </div>
            <div className={`${menu.CONTENT} min-w-[160px] mt-[64px]`} role="presentation">
              {[
                { label: "Urgent", color: "var(--p1-urgent)" },
                { label: "High", color: "var(--p2-high)" },
              ].map((p) => (
                <div key={p.label} className={menu.ITEM}>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                  <span className="flex-1">{p.label}</span>
                </div>
              ))}
            </div>
          </div>
          <Rule>
            Highlighted rows and an open submenu&rsquo;s parent are focus-ring blue with white text; destructive rows
            are red. Right-click a task row to see the real one.
          </Rule>
        </section>

        {/* Account */}
        <section className="space-y-3">
          <SectionHeader title="Account" />
          <div className="flex flex-wrap items-center gap-4 px-3">
            <Avatar user={USER} size={24} />
            <Avatar user={USER} size={32} />
            <Avatar user={{ email: "orbit@orbit.dev" }} size={40} />
            <div className="w-[240px] flex">
              <ProfileMenu user={USER} onOpenSettings={noop} onOpenHelp={noop} />
            </div>
          </div>
          <Rule>
            Avatar shows the Google photo, else initials on the green gradient; ProfileMenu is the sidebar foot row.
          </Rule>
        </section>

        {/* Mobile */}
        <section className="space-y-3">
          <SectionHeader title="Mobile Tab Bar" />
          {/* Static copy: MobileNav itself is position:fixed and md:hidden. */}
          <div className="flex items-center gap-3 px-3 py-4 rounded-[12px] bg-[var(--bg-hover)] mx-3">
            <nav aria-label="Tab bar example" className="mobile-tabbar flex-1 max-w-[340px] h-[60px] p-[5px] rounded-full flex">
              {TABS.map((t, i) => {
                const Icon = t.icon;
                const shown = tab === i;
                return (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => setTab(i)}
                    className="relative flex-1 min-w-0 h-full rounded-full flex flex-col items-center justify-center gap-[3px] cursor-pointer"
                  >
                    {shown && (
                      <motion.span
                        layoutId="ds-tab-active"
                        className="mobile-tabbar-active absolute inset-0 rounded-full"
                        transition={INDICATOR_SPRING}
                      />
                    )}
                    <Icon
                      className="relative w-5 h-5"
                      strokeWidth={shown ? 1.9 : 1.6}
                      style={{ color: shown ? paletteVar(t.tint) : "var(--text-secondary)" }}
                    />
                    <span
                      className="relative text-[10px] leading-[12px] font-medium"
                      style={{ color: shown ? "var(--text-primary)" : "var(--text-secondary)" }}
                    >
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </nav>
            <span className="w-[60px] h-[60px] shrink-0">
              <OrbitOrb phase="idle" />
            </span>
          </div>
          <Rule>
            Phones get a floating blurred pill (.mobile-tabbar) with a raised active pill (.mobile-tabbar-active) on
            INDICATOR_SPRING; press anywhere and slide to switch tabs. The voice orb sits to its right.
          </Rule>
        </section>

        {/* Voice */}
        <section className="space-y-3">
          <SectionHeader title="Voice" />
          <div className="flex flex-wrap items-end gap-6 px-3">
            {ORB_PHASES.map((phase) => (
              <div key={phase} className="flex flex-col items-center gap-1.5">
                <span className="w-14 h-14">
                  <OrbitOrb phase={phase} />
                </span>
                <span className="orbit-meta text-[var(--text-secondary)]">{phase}</span>
              </div>
            ))}
            {/* Miniature of .voice-frame: the real one is a fixed full-screen overlay. */}
            <div
              className="w-[96px] h-[150px] rounded-[22px] p-[8px] bg-[#97cd45]"
              aria-label="Voice frame example"
              role="img"
            >
              <div className="w-full h-full rounded-[14px] bg-[var(--bg-canvas)] shadow-[inset_0_0_28px_2px_rgba(151,205,69,0.55)]" />
            </div>
          </div>
          <Rule>
            Hold to talk, double tap for hands-free. While listening or thinking the screen gets the green #97cd45
            frame; the orb rests when idle, tumbles while listening and spins fast while thinking.
          </Rule>
        </section>

        {/* Motion */}
        <section className="space-y-3">
          <SectionHeader title="Motion (lib/motion.ts)" />
          <div className="space-y-2 px-3">
            {SPRINGS.map((spring) => (
              <SpringDemo key={spring.name} {...spring} />
            ))}
          </div>
          <Rule>Use these shared transitions; don&rsquo;t hand-tune new springs. Click one to play it.</Rule>
        </section>

        {/* Elevation Layers */}
        <section className="space-y-3">
          <SectionHeader title="5-Level Spatial Elevation (Z0–Z4)" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-3">
            <div className="surface-z0 p-4 rounded-[12px] border border-[var(--border-hairline)]">
              <div className="orbit-nav-item">Z0 Canvas</div>
              <p className="orbit-meta text-[var(--text-tertiary)] mt-1">Flat atmospheric backdrop</p>
            </div>
            <div className="surface-z3 p-4 rounded-[12px]">
              <div className="orbit-nav-item">Z3 Frosted Panel</div>
              <p className="orbit-meta text-[var(--text-tertiary)] mt-1">Details panel, popovers &amp; menus</p>
            </div>
            <div className="surface-z4 p-4">
              <div className="orbit-nav-item">Z4 Spotlight</div>
              <p className="orbit-meta text-[var(--text-tertiary)] mt-1">Quick Capture &amp; Cmd+K</p>
            </div>
          </div>
        </section>

        {/* Progressive Blur Scroll Playground */}
        <section className="space-y-3">
          <SectionHeader title="3-Stop Progressive Blur Scroll Ramp (4px → 10px → 20px)" />
          <div className="mx-3 relative h-[210px] rounded-[12px] border border-[var(--border-hairline)] overflow-hidden bg-[var(--bg-surface)]">
            <div className="h-full overflow-y-auto pb-10">
              <div className="progressive-blur-top px-4 py-3">
                <ProgressiveBlurBackdrop direction="top" />
                <div className="relative z-20 flex items-center justify-between">
                  <span className="text-[14px] font-semibold">Scroll tasks underneath</span>
                  <Badge tone="accent">120fps-safe</Badge>
                </div>
              </div>
              <div className="px-4 space-y-2 pt-1">
                {[
                  "Review Q1 platform headcount memo",
                  "Approve cloud spend budget variance",
                  "Follow up with Staff Eng candidate",
                  "Draft RFC feedback on auth migration",
                  "Renew Indian passport appointment",
                  "Sync with Design on Orbit progressive blur",
                  "Prepare weekly EM leadership update",
                ].map((label, idx) => (
                  <div
                    key={label}
                    className="flex items-center justify-between py-1.5 text-[13.5px] text-[var(--text-primary)]"
                  >
                    <span>{label}</span>
                    <span className="orbit-meta text-[var(--text-tertiary)]">{(idx + 1) * 10}m</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8">
              <ProgressiveBlurBackdrop direction="bottom" className="top-0" />
            </div>
          </div>
        </section>
      </div>
    </TaskSheet>
  );
}
