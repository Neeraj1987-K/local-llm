import type { Hit } from "../types";

export function parseAdditionalQueries(response: string, maxQueries = 2): string[] {
  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end <= start) return [];

  try {
    const parsed: unknown = JSON.parse(response.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object" || !("queries" in parsed) || !Array.isArray(parsed.queries)) return [];

    const queries = parsed.queries.filter((query): query is string => typeof query === "string")
      .map((query) => query.trim().slice(0, 200))
      .filter(Boolean);
    return [...new Map(queries.map((query) => [query.toLowerCase(), query])).values()].slice(0, maxQueries);
  } catch {
    return [];
  }
}

export function mergeNewHits(existing: Hit[], additions: Hit[], maxHits: number): Hit[] {
  const merged = [...existing];
  const seen = new Set(existing.map((hit) => `${hit.file}\0${hit.text}`));

  for (const hit of additions) {
    const key = `${hit.file}\0${hit.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(hit);
    if (merged.length >= maxHits) break;
  }

  return merged;
}
