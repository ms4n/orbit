import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles/tokens.css";
import { App } from "./App";
import { QuickAddPage } from "./features/quick-add/QuickAddPage";
import { AccountProvider } from "./hooks/useAccounts";
import { installIOSHaptics } from "./lib/haptics";
import { startAppUpdates } from "./lib/appUpdate";
import { installFocusRefresh } from "./lib/sync";

installIOSHaptics();
startAppUpdates();
installFocusRefresh();

const queryClient = new QueryClient();

// The public notice board: no sign-in, kept out of the app's own bundle.
const PublicBoardPage = lazy(() =>
  import("./features/public-board/PublicBoardPage").then((m) => ({ default: m.PublicBoardPage }))
);
const isPublicBoard = window.location.pathname === "/board";
// One public report on its own page: /r/<number>.
const PublicReportPage = lazy(() =>
  import("./features/public-board/PublicReportPage").then((m) => ({ default: m.PublicReportPage }))
);
const publicReportNumber = Number(/^\/r\/(\d+)\/?$/.exec(window.location.pathname)?.[1]) || null;

// The desktop app's floating quick-add window loads /quick.
const isQuickAdd = window.location.pathname === "/quick";
if (isQuickAdd) document.documentElement.classList.add("quick-window");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {isPublicBoard ? (
        <Suspense fallback={null}>
          <PublicBoardPage />
        </Suspense>
      ) : publicReportNumber ? (
        <Suspense fallback={null}>
          <PublicReportPage number={publicReportNumber} />
        </Suspense>
      ) : (
        <AccountProvider>{isQuickAdd ? <QuickAddPage /> : <App />}</AccountProvider>
      )}
    </QueryClientProvider>
  </StrictMode>
);
