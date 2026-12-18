import { AccountMenuButton } from "../components/AccountMenuButton";
import { PublicBoard } from "../features/public-board/PublicBoardPage";

/** In the Works as visitors see it (/board), read-only inside the app. */
export function RoadmapView({ onOpenMobileMenu }: { onOpenMobileMenu?: () => void }) {
  return <PublicBoard embedded leading={<AccountMenuButton onOpenMenu={onOpenMobileMenu} />} />;
}
