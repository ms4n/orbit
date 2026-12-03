/**
 * Detects Linear issue URLs (e.g. https://linear.app/acme/issue/ENG-142/fix-auth)
 * and extracts the compact issue key (ENG-142) for crisp inline chips.
 */
export function parseLinearUrl(url: string | null | undefined): { key: string; url: string } | null {
  if (!url) return null;
  const match = url.match(/^https:\/\/linear\.app\/[^/]+\/issue\/([A-Z0-9]+-\d+)/i);
  if (!match || !match[1]) return null;
  return { key: match[1].toUpperCase(), url };
}

/**
 * Generates a lexicographic midpoint string between `prev` and `next` for
 * single-row UPDATE drag-and-drop reordering without external dependencies.
 */
export function midpointOrder(prev: string | null, next: string | null): string {
  const MIN = 48; // '0'
  const MAX = 122; // 'z'
  const a = prev ?? "";
  const b = next ?? "";
  let i = 0;
  let result = "";

  while (true) {
    const codeA = i < a.length ? a.charCodeAt(i) : MIN;
    const codeB = i < b.length ? b.charCodeAt(i) : MAX;
    if (codeA === codeB) {
      result += String.fromCharCode(codeA);
      i += 1;
      continue;
    }
    if (codeB - codeA > 1) {
      result += String.fromCharCode(Math.floor((codeA + codeB) / 2));
      return result;
    }
    result += String.fromCharCode(codeA);
    i += 1;
  }
}
