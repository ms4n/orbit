import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { REPORT_STATUS_LABELS, REPORT_TYPE_LABELS, type ReportStatus } from "@orbit/shared";
import type { PublicReportCard } from "./public-report";
import { BOARD, SITE } from "./meta";

/**
 * Link preview images, 1200 x 630 PNG: satori lays out the card as SVG,
 * resvg rasterises it. Colours are the app's light theme tokens
 * (apps/web/src/styles/tokens.css). The app's system font can't be embedded,
 * so text is Inter (SIL Open Font License, from @fontsource/inter).
 */

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const T = {
  canvas: "#F5F5F7", // --bg-canvas
  surface: "#FFFFFF", // --bg-surface
  hairline: "rgba(0, 0, 0, 0.055)", // --border-hairline
  primary: "#1D1D1F", // --text-primary
  secondary: "#86868B", // --text-secondary
  tertiary: "#AEAEB2", // --text-tertiary
  softFill: "rgba(0, 0, 0, 0.045)", // --accent-soft / --bg-active
  success: "#34C759", // --status-success
  successFill: "rgba(52, 199, 89, 0.12)", // Badge "success": status-success at 12%
  gray: "#8E8E93", // --palette-gray
};

const STATUS_CHIP: Record<ReportStatus, { color: string; background: string }> = {
  new: { color: T.secondary, background: T.softFill },
  in_progress: { color: T.primary, background: T.softFill },
  done: { color: T.success, background: T.successFill },
};

// Fonts and logo, loaded once.

type Font = { name: string; data: Buffer; weight: 500 | 600 | 700; style: "normal" };
let fonts: Font[] | null = null;
function loadFonts(): Font[] {
  if (fonts) return fonts;
  const require = createRequire(import.meta.url);
  const list: Font[] = [];
  for (const weight of [500, 600, 700] as const) {
    for (const subset of ["latin", "latin-ext"]) {
      const file = require.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-normal.woff`);
      list.push({ name: "Inter", data: readFileSync(file), weight, style: "normal" });
    }
  }
  fonts = list;
  return list;
}

let logo: string | null | undefined;
/** The Orbit logo as a data URI: from the built web app, else its source (dev). */
function loadLogo(staticDir: string | undefined): string | null {
  if (logo !== undefined) return logo;
  const candidates = [
    staticDir && join(staticDir, "icons", "orbit-logo-128.png"),
    fileURLToPath(new URL("../../../web/public/icons/orbit-logo-128.png", import.meta.url)),
    fileURLToPath(new URL("../../web/public/icons/orbit-logo-128.png", import.meta.url)),
  ].filter((p): p is string => Boolean(p));
  const found = candidates.find((p) => existsSync(p));
  logo = found ? `data:image/png;base64,${readFileSync(found).toString("base64")}` : null;
  if (!found) console.warn("[og] orbit-logo-128.png not found; previews render without the logo");
  return logo;
}

// A tiny element builder (satori takes React-shaped objects; no JSX needed).

type Style = Record<string, string | number>;
interface Node {
  type: string;
  props: { style?: Style; children?: Child | Child[]; src?: string; width?: number; height?: number };
}
type Child = Node | string | null;
const el = (type: string, style: Style, children?: Child | Child[], extra: Partial<Node["props"]> = {}): Node => ({
  type,
  props: { style, children, ...extra },
});

/** "15 Dec 2026, 7:28 PM IST", as the app's timeline writes it. */
const IST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
export function formatIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${IST.format(d).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase())} IST`;
}

const HEX = /^#[0-9a-f]{6}$/i;
const FRAME_PAD = 48;

function header(staticDir: string | undefined, label?: string): Node {
  const src = loadLogo(staticDir);
  return el("div", { display: "flex", alignItems: "center", gap: 20 }, [
    src ? el("img", { width: 64, height: 64 }, undefined, { src, width: 64, height: 64 }) : null,
    label ? el("div", { fontSize: 32, fontWeight: 600, color: T.primary, letterSpacing: -0.4 }, label) : null,
  ]);
}

function frame(children: Child[]): Node {
  return el(
    "div",
    { width: OG_WIDTH, height: OG_HEIGHT, display: "flex", position: "relative", backgroundColor: T.canvas, fontFamily: "Inter" },
    el(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        position: "absolute",
        left: FRAME_PAD,
        top: FRAME_PAD,
        boxSizing: "border-box",
        width: OG_WIDTH - 2 * FRAME_PAD,
        height: OG_HEIGHT - 2 * FRAME_PAD,
        padding: "52px 64px",
        backgroundColor: T.surface,
        borderRadius: 32,
        border: `1px solid ${T.hairline}`,
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04), 0 18px 38px rgba(0, 0, 0, 0.06)",
      },
      children
    )
  );
}

function chip(text: string, color: string, background: string, dot?: string): Node {
  return el(
    "div",
    {
      display: "flex",
      alignItems: "center",
      gap: 12,
      padding: "10px 22px",
      borderRadius: 999,
      backgroundColor: background,
      color,
      fontSize: 26,
      fontWeight: 600,
    },
    [dot ? el("div", { width: 14, height: 14, borderRadius: 999, backgroundColor: dot }) : null, text]
  );
}

function reportCard(report: PublicReportCard, staticDir: string | undefined): Node {
  const status = STATUS_CHIP[report.status] ?? STATUS_CHIP.new;
  const verb = report.type === "bug" ? "Reported" : report.type === "task" ? "Created" : "Requested";
  const when = formatIST(report.createdAt);
  return frame([
    header(staticDir, BOARD.name),
    el(
      "div",
      { display: "flex", marginTop: 36, fontSize: 28, fontWeight: 500, color: T.secondary },
      `#${report.number} · ${REPORT_TYPE_LABELS[report.type].one}`
    ),
    el(
      "div",
      {
        display: "block",
        width: "100%",
        marginTop: 14,
        fontSize: 60,
        fontWeight: 700,
        lineHeight: 1.14,
        letterSpacing: -1.4,
        color: T.primary,
        lineClamp: 3,
        overflow: "hidden",
        wordBreak: "break-word",
      },
      report.title
    ),
    el("div", { display: "flex", flexGrow: 1 }),
    el("div", { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 24, marginTop: 28 }, [
      el("div", { display: "flex", alignItems: "center", gap: 14 }, [
        chip(REPORT_STATUS_LABELS[report.status] ?? report.status, status.color, status.background),
        chip(report.project.name, T.secondary, T.softFill, HEX.test(report.project.color) ? report.project.color : T.gray),
      ]),
      when ? el("div", { display: "flex", fontSize: 26, fontWeight: 500, color: T.secondary }, `${verb} ${when}`) : null,
    ]),
  ]);
}

function genericCard(kind: "board" | "site", staticDir: string | undefined): Node {
  const { name, description } = kind === "board" ? BOARD : SITE;
  return frame([
    header(staticDir, kind === "board" ? SITE.name : undefined),
    el("div", { display: "flex", flexGrow: 1 }),
    el("div", { display: "flex", fontSize: 88, fontWeight: 700, letterSpacing: -2.4, color: T.primary }, name),
    el("div", { display: "flex", marginTop: 18, fontSize: 34, fontWeight: 500, lineHeight: 1.3, color: T.secondary, maxWidth: 900 }, description),
  ]);
}

async function renderPng(node: Node): Promise<Buffer> {
  const svg = await satori(node as never, { width: OG_WIDTH, height: OG_HEIGHT, fonts: loadFonts() });
  return new Resvg(svg, { fitTo: { mode: "width", value: OG_WIDTH } }).render().asPng();
}

// Rendered PNGs, least recently used dropped first. A render in progress is shared.

const MAX_CACHED = 100;
const cache = new Map<string, Promise<Buffer>>();

function cached(key: string, render: () => Promise<Buffer>): Promise<Buffer> {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const png = render();
  cache.set(key, png);
  png.catch(() => cache.delete(key));
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return png;
}

/** Keyed by number and updatedAt, plus the project's name and colour (a rename doesn't touch the report). */
export function reportImage(report: PublicReportCard, staticDir: string | undefined): Promise<Buffer> {
  const key = `r:${report.number}:${report.updatedAt}:${report.project.name}:${report.project.color}`;
  return cached(key, () => renderPng(reportCard(report, staticDir)));
}

export function genericImage(kind: "board" | "site", staticDir: string | undefined): Promise<Buffer> {
  return cached(`g:${kind}`, () => renderPng(genericCard(kind, staticDir)));
}

