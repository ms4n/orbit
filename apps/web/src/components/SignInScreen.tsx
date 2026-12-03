import { FloatingPanel } from "./ui";

export function SignInScreen() {
  return (
    <div className="h-full flex items-center justify-center px-4">
      <FloatingPanel className="max-w-[360px] w-full rounded-[16px] p-7 text-center space-y-5">
        <img
          src="/icons/orbit-logo-128.png"
          alt=""
          width={44}
          height={44}
          className="w-11 h-11 mx-auto select-none"
          draggable={false}
        />
        <div className="space-y-1.5">
          <h1 className="orbit-view-title text-[22px]">Orbit</h1>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            Personal Task OS. Sign in with your allowlisted Google account to continue.
          </p>
        </div>
        <a
          href="/auth/google"
          style={{ backgroundColor: "var(--accent-primary)" }}
          className="block w-full py-2.5 rounded-[9px] text-[14px] font-medium text-[var(--accent-contrast)] hover:opacity-95"
        >
          Continue with Google
        </a>
      </FloatingPanel>
    </div>
  );
}
