import { and, asc, eq, or } from "drizzle-orm";
import { REPORT_TYPES, type ReportStatus, type ReportType } from "@orbit/shared";
import type { Db } from "../db/client";
import { reportPages, reportProjectLinks, reportProjects, reportTeamLinks, reportTeams, reports } from "../db/schema";
import { maskEmails, publicReportBody } from "../services/report-service";

/** What a link preview shows of one report on In the Works. */
export interface PublicReportCard {
  number: number;
  type: ReportType;
  /** Emails masked. */
  title: string;
  /** The readme as plain text (the pinned public page, else the body), emails masked. */
  readme: string;
  status: ReportStatus;
  /** Its first public project. */
  project: { name: string; color: string };
  createdAt: string;
  updatedAt: string;
}

/**
 * One report, only if it is on the public board: the same rule as
 * ReportService.publicBoard (any of its projects public, not hidden). Missing
 * and private reports both come back null, so a caller can't tell them apart.
 */
export async function findPublicReport(db: Db, number: number): Promise<PublicReportCard | null> {
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  const [row] = await db
    .select({
      id: reports.id,
      number: reports.number,
      type: reports.type,
      title: reports.title,
      body: reports.body,
      status: reports.status,
      pinnedPageId: reports.pinnedPageId,
      createdAt: reports.createdAt,
      updatedAt: reports.updatedAt,
    })
    .from(reports)
    .where(and(eq(reports.number, number), eq(reports.hiddenFromPublic, 0)))
    .limit(1);
  if (!row || !(REPORT_TYPES as readonly string[]).includes(row.type)) return null;
  // First public project (either directly public or belonging to a public team), in the report's order.
  const [project] = await db
    .select({ name: reportProjects.name, color: reportProjects.color })
    .from(reportProjectLinks)
    .innerJoin(reportProjects, eq(reportProjectLinks.projectId, reportProjects.id))
    .leftJoin(reportTeams, eq(reportProjects.teamId, reportTeams.id))
    .where(and(eq(reportProjectLinks.reportId, row.id), or(eq(reportProjects.isPublic, 1), eq(reportTeams.isPublic, 1))))
    .orderBy(asc(reportProjectLinks.position), asc(reportProjectLinks.projectId))
    .limit(1);

  let badge = project;
  if (!badge) {
    // Fallback: report is public via a directly linked public team.
    const [team] = await db
      .select({ name: reportTeams.name, color: reportTeams.color })
      .from(reportTeamLinks)
      .innerJoin(reportTeams, eq(reportTeamLinks.teamId, reportTeams.id))
      .where(and(eq(reportTeamLinks.reportId, row.id), eq(reportTeams.isPublic, 1)))
      .orderBy(asc(reportTeams.sortOrder), asc(reportTeams.name))
      .limit(1);
    badge = team;
  }
  if (!badge) return null;

  let readme = row.body;
  if (row.pinnedPageId) {
    // The pinned tab is the readme only while it is public, as on the board.
    const [page] = await db
      .select({ body: reportPages.body })
      .from(reportPages)
      .where(and(eq(reportPages.id, row.pinnedPageId), eq(reportPages.reportId, row.id), eq(reportPages.isPublic, 1)))
      .limit(1);
    if (page) readme = page.body;
  }

  return {
    number: row.number,
    type: row.type as ReportType,
    title: maskEmails(row.title),
    readme: maskEmails(markdownToText(publicReportBody(readme))),
    status: row.status as ReportStatus,
    project: { name: maskEmails(badge.name), color: badge.color },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Markdown to one line of plain text, for a description. Images, code blocks and HTML are dropped. */
export function markdownToText(md: string): string {
  let s = md.replace(/\r\n?/g, "\n");
  s = s.replace(/^(```|~~~)[^\n]*\n[\s\S]*?(^\1[^\n]*$|$(?![\s\S]))/gm, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  s = s.replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, " ");
  s = s.replace(/<[^>\n]+>/g, " ");
  s = s.replace(/^\s*([-*_])(\s*\1){2,}\s*$/gm, " ");
  s = s.replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/gm, " ");
  // Block markers, possibly nested ("> - [x] item").
  for (let i = 0; i < 3; i++) {
    s = s.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)/gm, "");
  }
  s = s.replace(/\|/g, " ");
  s = s.replace(/`+([^`]*)`+/g, "$1");
  s = s.replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2");
  s = s.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2");
  s = s.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2");
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>|~])/g, "$1");
  s = s.replace(/&nbsp;/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

/** At most `max` characters, cut at a word where possible, with an ellipsis. */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}
