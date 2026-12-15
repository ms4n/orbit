import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { reports } from "../db/schema";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 512;
const EMBEDDING_TIMEOUT_MS = 6_000;
const OPENAI_EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";

export function embeddingTextForReport(r: { type: string; title: string; body: string }): string {
  const cleanBody = r.body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
  return `${r.type}: ${r.title.trim()}\n${cleanBody}`.trim();
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denom) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

function normalizeTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^\p{L}\d]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

/** Fast lexical similarity in [0, 1] used as fallback and tie-breaker. */
export function lexicalSimilarity(query: string, title: string, body: string): number {
  const qNorm = query.trim().toLowerCase();
  const tNorm = title.trim().toLowerCase();
  if (!qNorm) return 0;
  if (qNorm === tNorm) return 1;
  const qTokens = normalizeTokens(query);
  if (qTokens.size === 0) return tNorm.includes(qNorm) ? 0.65 : 0;

  const titleTokens = normalizeTokens(title);
  const bodyTokens = normalizeTokens(body.slice(0, 1200));

  let titleHits = 0;
  let anyHits = 0;
  for (const t of qTokens) {
    if (titleTokens.has(t)) titleHits++;
    if (titleTokens.has(t) || bodyTokens.has(t)) anyHits++;
  }
  const titleUnion = new Set([...qTokens, ...titleTokens]).size;
  const titleJaccard = titleUnion > 0 ? titleHits / titleUnion : 0;
  const coverage = anyHits / qTokens.size;
  const phraseBonus = tNorm.includes(qNorm) || qNorm.includes(tNorm) ? 0.2 : 0;
  return Math.min(0.99, Math.max(titleJaccard, coverage * 0.72) + phraseBonus);
}

export type EmbeddingFetcher = (text: string, apiKey: string) => Promise<number[] | null>;

/** Calls OpenAI text-embedding-3-small (512 dims). Returns null on any error so search degrades cleanly. */
export async function fetchOpenAiEmbedding(text: string, apiKey: string, send: typeof fetch = fetch): Promise<number[] | null> {
  const input = text.trim().slice(0, 4000);
  if (!input || !apiKey) return null;
  try {
    const res = await send(OPENAI_EMBEDDINGS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        dimensions: EMBEDDING_DIMENSIONS,
        input,
      }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ embedding?: unknown }> };
    const vec = json.data?.[0]?.embedding;
    if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS || !vec.every((n) => typeof n === "number")) {
      return null;
    }
    return vec;
  } catch {
    return null;
  }
}

/** Computes and persists a report's embedding in the background. Never throws. */
export async function refreshReportEmbedding(
  db: Db,
  apiKey: string | undefined,
  report: { id: string; type: string; title: string; body: string },
  embed: EmbeddingFetcher = fetchOpenAiEmbedding
): Promise<void> {
  if (!apiKey) return;
  try {
    const vec = await embed(embeddingTextForReport(report), apiKey);
    if (!vec) return;
    await db
      .update(reports)
      .set({ embedding: vec, embeddingModel: EMBEDDING_MODEL })
      .where(eq(reports.id, report.id));
  } catch {
    // Non-fatal: lexical matching always remains available.
  }
}
