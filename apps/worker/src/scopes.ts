/**
 * API token scopes (space separated in api_tokens.scopes). A token only gets
 * what it lists: write does not imply read, so a token made for one AI
 * integration can be kept to exactly the tools it needs.
 */
export const TOKEN_SCOPES = [
  "tasks:read",
  "tasks:write",
  "projects:read",
  "projects:write",
  "reports:read",
  "reports:write",
] as const;

export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** What tokens made before scopes were enforced carry (and the create default): everything but reports. */
export const DEFAULT_TOKEN_SCOPES = "tasks:read tasks:write projects:read projects:write";

export function parseScopes(raw: string | null | undefined): Set<string> {
  const list = (raw ?? "").split(/\s+/).filter(Boolean);
  return new Set(list.length > 0 ? list : DEFAULT_TOKEN_SCOPES.split(" "));
}

/** Scopes in `raw` that Orbit doesn't know, for rejecting a new token. */
export function unknownScopes(raw: string): string[] {
  const known = new Set<string>(TOKEN_SCOPES);
  return raw.split(/\s+/).filter((s) => s && !known.has(s));
}
