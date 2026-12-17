import { useCallback, useEffect, useState } from "react";
import { perAccountKey } from "../lib/account";

const read = (key: string, fallback: boolean) => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
};

/** A yes/no UI preference kept per account in localStorage (a folded sidebar section). */
export function useStoredFlag(base: string, fallback = false): [boolean, () => void] {
  const key = perAccountKey(base);
  const [value, setValue] = useState(() => read(key, fallback));
  useEffect(() => setValue(read(key, fallback)), [key, fallback]);
  const toggle = useCallback(() => {
    setValue((cur) => {
      const next = !cur;
      try {
        localStorage.setItem(key, next ? "1" : "0");
      } catch {
        /* storage unavailable: keep the in-memory value */
      }
      return next;
    });
  }, [key]);
  return [value, toggle];
}
