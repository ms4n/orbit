import { useEffect, useState } from "react";
import { FloatingPanel } from "./ui";
import { PasskeyMark, type PasskeyPhase } from "./PasskeyMark";
import { fetchAuthConfig, isPasskeyCancel, passkeysSupported, signInWithPasskey } from "../lib/passkeys";
import { haptic } from "../lib/haptics";

export function SignInScreen() {
  const [passkeys, setPasskeys] = useState(false);
  const [phase, setPhase] = useState<PasskeyPhase>("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!passkeysSupported) return;
    let alive = true;
    void fetchAuthConfig().then((c) => alive && setPasskeys(c.passkeys));
    return () => {
      alive = false;
    };
  }, []);

  const passkeySignIn = async () => {
    setError(null);
    setPhase("waiting");
    try {
      await signInWithPasskey();
      setPhase("done");
      haptic("success");
      // Let the check mark land, then load the app with the new session.
      window.setTimeout(() => window.location.replace("/"), 650);
    } catch (err) {
      setPhase("idle");
      if (!isPasskeyCancel(err)) setError(err instanceof Error ? err.message : "Couldn't sign in with a passkey.");
    }
  };

  return (
    <div className="h-full flex items-center justify-center px-4">
      <FloatingPanel className="max-w-[360px] w-full rounded-[16px] p-7 text-center space-y-5">
        {passkeys && phase !== "idle" ? (
          <PasskeyMark phase={phase} size={44} />
        ) : (
          <img
            src="/icons/orbit-logo-128.png"
            alt=""
            width={44}
            height={44}
            className="w-11 h-11 mx-auto select-none"
            draggable={false}
          />
        )}
        <div className="space-y-1.5">
          <h1 className="orbit-view-title text-[22px]">Orbit</h1>
          <p className="text-[13.5px] text-[var(--text-secondary)]">
            {passkeys
              ? "Personal Task OS. Sign in with your passkey or your allowlisted Google account."
              : "Personal Task OS. Sign in with your allowlisted Google account to continue."}
          </p>
        </div>
        {error && <p className="text-[12.5px] text-[var(--p1-urgent)]">{error}</p>}
        <div className="space-y-2">
          {passkeys && (
            <button
              type="button"
              onClick={passkeySignIn}
              disabled={phase !== "idle"}
              style={{ backgroundColor: "var(--accent-primary)" }}
              className="block w-full py-2.5 rounded-[9px] text-[14px] font-medium text-[var(--accent-contrast)] hover:opacity-95 active:scale-[0.985] transition-transform disabled:opacity-80 cursor-pointer"
            >
              {phase === "waiting" ? "Waiting for your device…" : phase === "done" ? "Signed in" : "Sign in with passkey"}
            </button>
          )}
          <a
            href="/auth/google"
            style={passkeys ? undefined : { backgroundColor: "var(--accent-primary)" }}
            className={
              passkeys
                ? "block w-full py-2.5 rounded-[9px] text-[14px] font-medium text-[var(--text-primary)] bg-[var(--bg-hover)] border border-[var(--border-hairline)] hover:bg-[var(--border-hairline)]"
                : "block w-full py-2.5 rounded-[9px] text-[14px] font-medium text-[var(--accent-contrast)] hover:opacity-95"
            }
          >
            Continue with Google
          </a>
        </div>
      </FloatingPanel>
    </div>
  );
}
