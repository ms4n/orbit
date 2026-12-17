/**
 * Typo-tolerant fuzzy search for the command palette. Pure and dependency
 * free, so it runs on every keystroke with no network.
 *
 * A query is split into tokens. Each token must match somewhere in a
 * document (a long query may miss one token, at a cost). A token scores by
 * its best match in any field, scaled by that field's weight:
 *
 *   exact word        1.00
 *   word prefix       0.90
 *   acronym           0.80   ("utr" for "UPI Transaction Reference")
 *   substring         0.70   ("sku43" in "SKU-43 mismatch")
 *   typo              0.60   (bounded Damerau-Levenshtein, also on word prefixes)
 *   consonant typo    0.45   ("sorsng" for "Sourcing")
 *   subsequence       0.25-0.40
 *
 * A whole-query hit on a field (exact, prefix, contiguous) adds a bonus, and
 * an exact "#18" or "18" on a numbered document tops everything.
 */

export interface SearchField {
  text: string | null | undefined;
  /** How much a hit here counts, 0..1. Titles 1, bodies lower. */
  weight?: number;
  /** Typo and subsequence matching (off for long bodies, where it turns up noise). */
  fuzzy?: boolean;
}

export interface SearchDoc {
  fields: SearchField[];
  /** A report's running number, for "#18". */
  number?: number;
}

interface PreparedField {
  norm: string;
  compact: string;
  tokens: string[];
  initials: string;
  weight: number;
  fuzzy: boolean;
}

export interface PreparedDoc {
  fields: PreparedField[];
  number?: number;
}

export interface PreparedQuery {
  raw: string;
  norm: string;
  compact: string;
  tokens: string[];
  /** Set for "#18" and "18". */
  number: number | null;
}

/** Score at or above which a hit is a confident, strong match. */
export const STRONG_MATCH = 0.6;
/** Score an exact "#number" hit gets, above anything text can reach. */
export const NUMBER_MATCH = 3;

const MAX_BODY_CHARS = 6000;

/** Lowercase, accents stripped, anything that isn't a letter or digit turned into a space. */
export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Splits letters from digits too, so "sku43" also reads as "sku 43". */
function tokenize(norm: string): string[] {
  if (!norm) return [];
  const out = new Set<string>();
  for (const word of norm.split(" ")) {
    if (!word) continue;
    out.add(word);
    const parts = word.match(/\p{L}+|\p{N}+/gu);
    if (parts && parts.length > 1) for (const p of parts) out.add(p);
  }
  return [...out];
}

/** Doubled letters collapsed and vowels dropped: "Sourcing" and "sorsng" both become close. */
function skeleton(token: string): string {
  const deduped = token.replace(/(.)\1+/g, "$1");
  return deduped[0] + deduped.slice(1).replace(/[aeiouy]/g, "");
}

/**
 * Damerau-Levenshtein (optimal string alignment) distance, giving up early:
 * returns max + 1 as soon as the distance must exceed max.
 */
export function damerauLevenshtein(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prevPrev: number[] = [];
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prevPrev[j - 2]! + 1);
      }
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Edits a query token may carry: none under 4 letters, 1 for 4-6, 2 from 7. */
export function allowedEdits(length: number): number {
  if (length < 4) return 0;
  if (length <= 6) return 1;
  return 2;
}

/** Whether every character of `needle` appears in `hay` in order; returns how tightly (0..1), or 0. */
function subsequence(needle: string, hay: string): number {
  if (!needle || needle.length > hay.length) return 0;
  let j = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < hay.length && j < needle.length; i++) {
    if (hay[i] === needle[j]) {
      if (first < 0) first = i;
      last = i;
      j++;
    }
  }
  if (j < needle.length) return 0;
  const span = last - first + 1;
  return needle.length / span;
}

function prepareField(field: SearchField): PreparedField | null {
  const text = field.text ?? "";
  if (!text.trim()) return null;
  const norm = normalize(text.length > MAX_BODY_CHARS ? text.slice(0, MAX_BODY_CHARS) : text);
  if (!norm) return null;
  const words = norm.split(" ");
  return {
    norm,
    compact: norm.replace(/ /g, ""),
    tokens: tokenize(norm),
    initials: words.map((w) => w[0] ?? "").join(""),
    weight: field.weight ?? 1,
    fuzzy: field.fuzzy ?? true,
  };
}

/** Normalizes a document once, so each keystroke only scores. */
export function prepareDoc(doc: SearchDoc): PreparedDoc {
  return {
    fields: doc.fields.map(prepareField).filter((f): f is PreparedField => f !== null),
    number: doc.number,
  };
}

export function parseQuery(raw: string): PreparedQuery {
  const norm = normalize(raw);
  const numberMatch = raw.trim().match(/^#?\s*(\d{1,7})$/);
  return {
    raw,
    norm,
    compact: norm.replace(/ /g, ""),
    tokens: norm ? norm.split(" ").filter(Boolean) : [],
    number: numberMatch ? Number(numberMatch[1]) : null,
  };
}

/** How well one query token matches one field, 0..1 (before the field's weight). */
function scoreToken(q: string, f: PreparedField): number {
  let best = 0;
  for (const t of f.tokens) {
    if (t === q) return 1;
    if (t.startsWith(q)) best = Math.max(best, 0.9 - Math.min(0.1, (t.length - q.length) * 0.01));
  }
  if (best >= 0.8) return best;
  if (q.length >= 2 && f.initials.startsWith(q)) best = Math.max(best, 0.8);
  if (best < 0.7 && (f.norm.includes(q) || (q.length >= 3 && f.compact.includes(q)))) best = Math.max(best, 0.7);
  if (best >= 0.7 || !f.fuzzy) return best;

  const edits = allowedEdits(q.length);
  if (edits > 0) {
    let typo = Infinity;
    for (const t of f.tokens) {
      if (t.length < 3 || /^\d+$/.test(t)) continue;
      // The whole word, and its prefixes around the query's length (people type the start of words).
      if (Math.abs(t.length - q.length) <= edits) typo = Math.min(typo, damerauLevenshtein(q, t, edits));
      for (let len = q.length - 1; len <= q.length + 1 && typo > 0; len++) {
        if (len < 3 || len >= t.length) continue;
        typo = Math.min(typo, damerauLevenshtein(q, t.slice(0, len), edits));
      }
      if (typo <= 1) break;
    }
    if (typo <= edits) best = Math.max(best, 0.6 - (typo - 1) * 0.08);
  }
  if (best >= 0.45) return best;

  // Phonetic-ish fallback: the same first letter and a consonant skeleton one edit apart.
  if (q.length >= 5) {
    const qs = skeleton(q);
    if (qs.length >= 4) {
      for (const t of f.tokens) {
        if (t[0] !== q[0] || t.length < 5) continue;
        const ts = skeleton(t);
        if (Math.abs(ts.length - qs.length) > 1) continue;
        if (damerauLevenshtein(qs, ts, 1) <= 1) {
          best = Math.max(best, 0.45);
          break;
        }
      }
    }
  }
  if (best > 0) return best;

  if (q.length >= 3) {
    const tight = subsequence(q, f.compact);
    if (tight >= 0.34) best = 0.25 + 0.15 * tight;
  }
  return best;
}

/**
 * How well a query matches a prepared document; 0 means no match.
 * Text matches land in 0..~1.6; an exact number match scores NUMBER_MATCH.
 */
export function scoreDoc(query: PreparedQuery, doc: PreparedDoc): number {
  if (query.number !== null && doc.number === query.number) return NUMBER_MATCH;
  if (query.tokens.length === 0) return 0;

  let total = 0;
  let misses = 0;
  for (const q of query.tokens) {
    let best = 0;
    for (const f of doc.fields) {
      const s = scoreToken(q, f) * f.weight;
      if (s > best) best = s;
    }
    if (best <= 0) misses++;
    total += best;
  }
  // Every token must land; a query of three or more words may miss one.
  const allowedMisses = query.tokens.length >= 3 ? 1 : 0;
  if (misses > allowedMisses) return 0;
  let score = total / query.tokens.length;
  if (misses > 0) score *= 0.7;

  // The whole query, as typed, on one field.
  let bonus = 0;
  for (const f of doc.fields) {
    let b = 0;
    if (f.norm === query.norm) b = 0.5;
    else if (f.norm.startsWith(query.norm)) b = 0.35;
    else if (query.tokens.length > 1 && f.norm.includes(query.norm)) b = 0.25;
    else if (query.compact.length >= 3 && f.compact.startsWith(query.compact)) b = 0.2;
    b *= f.weight;
    if (b > bonus) bonus = b;
  }
  return score + bonus;
}

/** Scores one query against one plain string (handy for tests and one-offs). */
export function fuzzyScore(query: string, text: string): number {
  return scoreDoc(parseQuery(query), prepareDoc({ fields: [{ text }] }));
}

export interface FuzzyHit<T> {
  item: T;
  score: number;
}

/**
 * Filters and ranks items by a query, best first. Pass prepared docs (from
 * prepareDoc, kept in a memo) so a keystroke does no normalizing work.
 */
export function fuzzyRank<T>(
  items: ReadonlyArray<{ item: T; doc: PreparedDoc }>,
  query: string | PreparedQuery,
  { limit = Infinity, minScore = 0 }: { limit?: number; minScore?: number } = {}
): FuzzyHit<T>[] {
  const q = typeof query === "string" ? parseQuery(query) : query;
  const hits: Array<FuzzyHit<T> & { index: number }> = [];
  items.forEach(({ item, doc }, index) => {
    const score = scoreDoc(q, doc);
    if (score > minScore) hits.push({ item, score, index });
  });
  // Stable: equal scores keep the caller's order.
  hits.sort((a, b) => b.score - a.score || a.index - b.index);
  return hits.slice(0, limit).map(({ item, score }) => ({ item, score }));
}
