import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles/tokens.css";
import { App } from "./App";
import { AccountProvider } from "./hooks/useAccounts";
import { installIOSHaptics } from "./lib/haptics";
import { startAppUpdates } from "./lib/appUpdate";

installIOSHaptics();
startAppUpdates();

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AccountProvider>
        <App />
      </AccountProvider>
    </QueryClientProvider>
  </StrictMode>
);
