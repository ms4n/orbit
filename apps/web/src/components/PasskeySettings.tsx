import { useEffect, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { Passkey } from "@orbit/shared";
import { Button, Input } from "./ui";
import { Fingerprint, Trash2 } from "./ui/Icon";
import { PasskeySheet } from "./PasskeySheet";
import { fetchAuthConfig, passkeyApi, passkeyOffer, passkeysSupported } from "../lib/passkeys";
import { formatIST } from "./ReportTimeline";

/** Settings > Passkeys: the signed-in account's passkeys. */
export function PasskeySettings() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    passkeyApi
      .list()
      .then(setPasskeys)
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load passkeys."));

  useEffect(() => {
    if (!passkeysSupported) {
      setEnabled(false);
      return;
    }
    void fetchAuthConfig().then((c) => {
      setEnabled(c.passkeys);
      if (c.passkeys) void load();
    });
  }, []);

  if (enabled === null) return null;
  if (!enabled) {
    return (
      <p className="orbit-meta text-[var(--text-tertiary)]">
        {passkeysSupported
          ? "Passkeys turn on once Orbit moves to orbit.liwip.com."
          : "Passkeys aren't available in this app yet. Use Orbit in Safari or Chrome to add one."}
      </p>
    );
  }

  const save = async (id: string) => {
    const name = draft.trim();
    setRenaming(null);
    if (!name) return;
    setPasskeys((list) => list.map((p) => (p.id === id ? { ...p, name } : p)));
    await passkeyApi.rename(id, name).catch(() => load());
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    setPasskeys((list) => list.filter((p) => p.id !== id));
    await passkeyApi.remove(id).catch(() => load());
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <p className="orbit-meta text-[var(--text-secondary)] max-w-[420px]">
          Sign in with Face ID, Touch ID or your device PIN. Each passkey works only for this account.
        </p>
        <Button variant="primary" size="md" className="shrink-0" onClick={() => setAdding(true)}>
          <Fingerprint className="w-4 h-4" strokeWidth={1.5} />
          Add passkey
        </Button>
      </div>

      {error && <p className="orbit-meta text-[var(--p1-urgent)]">{error}</p>}

      {passkeys.length === 0 ? (
        <p className="orbit-meta text-[var(--text-tertiary)]">No passkeys yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {passkeys.map((p) => (
            <li
              key={p.id}
              className="flex items-center justify-between gap-3 px-3 py-2.5 max-md:min-h-[52px] rounded-[9px] max-md:rounded-[12px] border border-[var(--border-hairline)]"
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <Fingerprint className="w-4 h-4 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.5} />
                <div className="min-w-0">
                  {renaming === p.id ? (
                    <Input
                      autoFocus
                      value={draft}
                      maxLength={60}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => void save(p.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void save(p.id);
                        if (e.key === "Escape") setRenaming(null);
                      }}
                      className="h-7"
                    />
                  ) : (
                    <button
                      type="button"
                      className="block max-w-full truncate text-left text-[13.5px] font-medium text-[var(--text-primary)] cursor-text"
                      title="Rename"
                      onClick={() => {
                        setDraft(p.name);
                        setRenaming(p.id);
                      }}
                    >
                      {p.name}
                    </button>
                  )}
                  <p className="truncate orbit-meta text-[var(--text-tertiary)]">
                    Added {formatIST(p.createdAt)}
                    {p.lastUsedAt ? ` · Last used ${formatIST(p.lastUsedAt)}` : " · Not used yet"}
                    {p.backedUp ? " · Synced" : ""}
                  </p>
                </div>
              </div>
              {confirmDelete === p.id ? (
                <div className="shrink-0 flex items-center gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                    Keep
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void remove(p.id)}>
                    Remove
                  </Button>
                </div>
              ) : (
                <Button
                  size="icon"
                  variant="danger"
                  aria-label={`Remove ${p.name}`}
                  title="Remove"
                  onClick={() => setConfirmDelete(p.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <AnimatePresence>
        {adding && (
          <PasskeySheet title="Add a passkey" onClose={() => setAdding(false)} onAdded={() => void load()} />
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * After a Google sign-in, offer a passkey once per account: shown while the
 * account has none and "Not now" hasn't been tapped on this device.
 */
export function PasskeyOffer({ email }: { email: string | undefined }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!email || !passkeysSupported) return;
    let alive = true;
    void (async () => {
      if (passkeyOffer.dismissed(email)) return;
      const config = await fetchAuthConfig();
      if (!config.passkeys) return;
      const list = await passkeyApi.list().catch(() => null);
      // Give the app a moment to settle before the sheet rises.
      if (alive && list && list.length === 0) window.setTimeout(() => alive && setShow(true), 900);
    })();
    return () => {
      alive = false;
    };
  }, [email]);

  return (
    <AnimatePresence>
      {show && email && (
        <PasskeySheet
          onClose={() => setShow(false)}
          onNotNow={() => passkeyOffer.dismiss(email)}
          onAdded={() => passkeyOffer.dismiss(email)}
        />
      )}
    </AnimatePresence>
  );
}
