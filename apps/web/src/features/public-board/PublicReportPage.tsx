import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { StickyBlurHeader, TaskSheet } from "../../components/ui";
import { useTheme } from "../../hooks/useTheme";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { fetchPublicReports } from "../../lib/reportsApi";
import { CopyLinkButton, PublicReportContent, PublicReportLabel } from "./PublicReportView";

const link = "text-[var(--accent-primary)] hover:underline";

/**
 * One public report on its own page (/r/<number>), like a gist: the same
 * read-only view as the In the Works sheet, for a link anyone can open.
 */
export function PublicReportPage({ number }: { number: number }) {
  useTheme();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const query = useQuery({ queryKey: ["orbit", "public-board"], queryFn: () => fetchPublicReports(), refetchInterval: 60_000 });
  const report = query.data?.reports.find((r) => r.number === number) ?? null;
  const [tab, setTab] = useState<string | null>(() => new URLSearchParams(window.location.search).get("tab"));

  useEffect(() => {
    const url = new URL(window.location.href);
    if (tab) url.searchParams.set("tab", tab);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [tab]);

  useEffect(() => {
    document.title = report ? `#${report.number} ${report.title} · In the Works` : "In the Works · Orbit";
  }, [report]);

  return (
    <div className="h-full flex md:p-2 surface-z0 overflow-hidden">
      <TaskSheet bottomMist="subtle">
        <StickyBlurHeader>
          <a
            href={report ? `/board?type=${report.type}` : "/board"}
            className="inline-flex items-center gap-2.5 min-w-0 max-md:min-h-10 touch-manipulation [-webkit-tap-highlight-color:transparent]"
          >
            <img src="/icons/orbit-logo-64.png" alt="" width={22} height={22} className="w-[22px] h-[22px] shrink-0" draggable={false} />
            <span className="orbit-view-title truncate">In the Works</span>
          </a>
        </StickyBlurHeader>

        {/* Bottom room so the comment composer clears the home indicator (phones) and the sheet's edge. */}
        <div className="px-4 md:px-6 max-md:px-5 pb-10 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <div className="max-w-[760px] mx-auto space-y-3 max-md:space-y-3.5">
            {query.isLoading ? (
              <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
            ) : query.error ? (
              <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">
                Couldn&apos;t load this report. Try again in a moment.
              </p>
            ) : !report ? (
              <div className="py-14 text-center space-y-1.5">
                <p className="text-[14px] text-[var(--text-secondary)]">This report isn&apos;t public.</p>
                <p className="orbit-meta text-[var(--text-tertiary)]">
                  It may be private or no longer exist.{" "}
                  <a href="/board" className={link}>
                    See what&apos;s in the works
                  </a>
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 max-md:-mr-2">
                  <PublicReportLabel report={report} />
                  <CopyLinkButton number={report.number} touch={!isDesktop} />
                </div>
                <PublicReportContent report={report} tab={tab} onTab={setTab} dropdown={!isDesktop} />
              </>
            )}
          </div>
        </div>
      </TaskSheet>
    </div>
  );
}
