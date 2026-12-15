import { AccountMenuButton } from "../components/AccountMenuButton";
import { ExternalLink } from "../components/ui/Icon";
import { PublicBoard } from "../features/public-board/PublicBoardPage";
import { openExternal } from "../lib/desktop";

/** In the Works as visitors see it (/board), read-only inside the app. */
export function RoadmapView({ onOpenMobileMenu }: { onOpenMobileMenu?: () => void }) {
  const publicUrl = `${window.location.origin}/board`;
  return (
    <PublicBoard
      embedded
      header={
        <>
          <div className="flex items-center gap-1 md:gap-0">
            <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
            <h1 className="orbit-view-title truncate">Roadmap</h1>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 orbit-meta text-[var(--text-tertiary)]">
            <span>This is what visitors see on the public page.</span>
            <a
              href={publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                // The desktop app hands links to the default browser.
                e.preventDefault();
                openExternal(publicUrl);
              }}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] touch-manipulation"
            >
              Open public page
              <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
            </a>
          </p>
        </>
      }
    />
  );
}
