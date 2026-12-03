import { useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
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

export function DesignSystemView() {
  const [checks, setChecks] = useState<Record<number, boolean>>({ 1: false, 2: false, 3: true, 4: false });

  return (
    <TaskSheet>
      <StickyBlurHeader>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="orbit-view-title">Orbit Design System</h1>
            <p className="orbit-meta text-[var(--text-secondary)] mt-0.5">
              Airy, Pre-Liquid Glass macOS — live token &amp; primitive specimen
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
            <div className="orbit-view-title">View Title — 26px / 32px SemiBold</div>
            <div className="orbit-section-header">Section Header — 12px / 16px SemiBold</div>
            <div className="orbit-task-title">
              Task Title — 14px / 20px Regular-Medium (never wraps past 2 lines in list view)
            </div>
            <div className="orbit-meta text-[var(--text-secondary)]">
              Task Metadata — 12px / 16px tabular-nums · 15m · Dec 12 · 2026-12-04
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
          </div>
          <div className="flex flex-wrap items-center gap-2 px-3 pt-1">
            <Badge tone="neutral">Neutral</Badge>
            <Badge tone="accent">#ops</Badge>
            <Badge tone="waiting">Waiting</Badge>
            <Badge tone="urgent" pill={false}>Due Tomorrow</Badge>
            <Badge tone="high">P2 High</Badge>
            <Badge tone="success">Completed</Badge>
            <span className="inline-flex items-center gap-1.5 orbit-meta text-[var(--text-secondary)]">
              <ProjectDot color="#8E8E93" /> Engineering
            </span>
          </div>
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
              <p className="orbit-meta text-[var(--text-tertiary)] mt-1">Details panel &amp; popovers</p>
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
