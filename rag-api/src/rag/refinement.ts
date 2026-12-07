import type { Hit } from "../types";

export type SearchRewrite = {
  standaloneQuery: string;
  queries: string[];
  historySummary: string;
};

export function parseSearchRewrite(response: string, fallbackQuestion: string): SearchRewrite {
  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return { standaloneQuery: fallbackQuestion, queries: [], historySummary: "" };
  }
  try {
    const parsed: unknown = JSON.parse(response.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object") throw new Error("Invalid rewrite response.");
    const value = parsed as Record<string, unknown>;
    const rawQueries = Array.isArray(value.queries)
      ? value.queries.filter((query): query is string => typeof query === "string")
        .map((query) => query.trim().slice(0, 200)).filter(Boolean)
      : [];
    const seen = new Set<string>();
    const queries = rawQueries.filter((query) => {
      const key = query.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 3);
    return {
      standaloneQuery: typeof value.standalone_query === "string" && value.standalone_query.trim()
        ? value.standalone_query.trim().slice(0, 500)
        : fallbackQuestion,
      queries,
      historySummary: typeof value.history_summary === "string" ? value.history_summary.trim().slice(0, 700) : "",
    };
  } catch {
    return { standaloneQuery: fallbackQuestion, queries: [], historySummary: "" };
  }
}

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
