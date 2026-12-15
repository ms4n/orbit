import { createHash } from "node:crypto";
import type { Db } from "../db/client";
import { findPublicReport, truncate } from "./public-report";

/**
 * Link previews (Open Graph / Twitter cards) for the app shell. A shared
 * /r/<number> or /board?n=<number> link of a public report gets that report's
 * title, readme and image; anything else gets generic tags.
 */

export const SITE = {
  name: "Orbit",
  description: "Fast, airy personal task OS for engineering leaders.",
} as const;

export const BOARD = {
  name: "In the Works",
  description: "Bug reports and feature requests for Orbit, and where each one stands.",
} as const;

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  siteName: string;
  image: string;
  imageAlt: string;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ESCAPES[ch]!);

/** The report a shell URL points at: /r/24 or /board?type=bug&n=24. */
export function reportNumberFor(path: string, query: Record<string, string>): number | null {
  const direct = /^\/r\/(\d{1,9})\/?$/.exec(path);
  if (direct) return Number(direct[1]);
  if (/^\/board\/?$/.test(path) && /^\d{1,9}$/.test(query.n ?? "")) return Number(query.n);
  return null;
}

export function isBoardPath(path: string): boolean {
  return /^\/(board|r\/\d{1,9})\/?$/.test(path);
}

/** Tags for this shell URL. A failing lookup falls back to generic tags: the app must still load. */
export async function metaFor(db: Db, appUrl: string, path: string, query: Record<string, string>): Promise<PageMeta> {
  const number = reportNumberFor(path, query);
  const board: PageMeta = {
    title: BOARD.name,
    description: BOARD.description,
    url: number ? `${appUrl}/r/${number}` : `${appUrl}/board`,
    siteName: BOARD.name,
    image: `${appUrl}/og/board.png`,
    imageAlt: BOARD.name,
  };
  if (number) {
    let report = null;
    try {
      report = await findPublicReport(db, number);
    } catch (err) {
      console.error("[og] report lookup failed", err instanceof Error ? err.message : err);
    }
    if (!report) return board;
    const version = createHash("sha256").update(`${report.updatedAt}|${report.project.name}|${report.project.color}`).digest("hex");
    return {
      title: `#${report.number} ${report.title}`,
      description: truncate(report.readme || BOARD.description, 160),
      url: `${appUrl}/r/${report.number}`,
      siteName: BOARD.name,
      image: `${appUrl}/og/r/${report.number}.png?v=${version.slice(0, 12)}`,
      imageAlt: `#${report.number} ${report.title}`,
    };
  }
  if (isBoardPath(path)) return board;
  return {
    title: SITE.name,
    description: SITE.description,
    url: `${appUrl}/`,
    siteName: SITE.name,
    image: `${appUrl}/og/site.png`,
    imageAlt: SITE.name,
  };
}

/** Puts the tags in <head>, replacing <title>. Every value is escaped. */
export function injectMeta(html: string, meta: PageMeta): string {
  const tag = (attr: "property" | "name", key: string, value: string) =>
    `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`;
  const pageTitle = meta.siteName === meta.title ? meta.title : `${meta.title} · ${meta.siteName}`;
  const tags = [
    `<title>${escapeHtml(pageTitle)}</title>`,
    tag("name", "description", meta.description),
    tag("property", "og:title", meta.title),
    tag("property", "og:description", meta.description),
    tag("property", "og:url", meta.url),
    tag("property", "og:site_name", meta.siteName),
    tag("property", "og:type", "website"),
    tag("property", "og:image", meta.image),
    tag("property", "og:image:type", "image/png"),
    tag("property", "og:image:width", "1200"),
    tag("property", "og:image:height", "630"),
    tag("property", "og:image:alt", meta.imageAlt),
    tag("name", "twitter:card", "summary_large_image"),
    tag("name", "twitter:title", meta.title),
    tag("name", "twitter:description", meta.description),
    tag("name", "twitter:image", meta.image),
  ].join("\n    ");
  const withoutTitle = html.replace(/<title>[\s\S]*?<\/title>/i, "<!--orbit-meta-->");
  const anchor = withoutTitle.includes("<!--orbit-meta-->") ? "<!--orbit-meta-->" : "</head>";
  // A function replacement, so "$" in a title is never read as a pattern.
  return withoutTitle.replace(anchor, () => (anchor === "</head>" ? `${tags}\n  </head>` : tags));
}
