const STOP = new Set(
  "a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them then there these they this to was we were what when where which who why will with you your".split(" ")
);

export function tokenize(s: string): string[] {
  const out: string[] = [];
  for (const m of s.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const t = m[0];
    if (t.length > 1 && !STOP.has(t)) out.push(t);
  }
  return out;
}

export type Bm25 = {
  postings: Map<string, [number, number][]>; // term -> [chunkId, termFrequency][]
  len: number[];
  avg: number;
  n: number;
};

export function buildBm25(texts: string[]): Bm25 {
  const postings = new Map<string, [number, number][]>();
  const len: number[] = [];
  texts.forEach((text, id) => {
    const toks = tokenize(text);
    len.push(toks.length);
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const [t, c] of tf) {
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push([id, c]);
    }
  });
  const avg = len.reduce((a, b) => a + b, 0) / Math.max(len.length, 1) || 1;
  return { postings, len, avg, n: texts.length };
}

/** Returns chunkId -> BM25 score for every chunk that shares a term with the query. */
export function bm25Search(idx: Bm25, query: string, k1 = 1.5, b = 0.75): Map<number, number> {
  const scores = new Map<number, number>();
  const queryTerms = tokenize(query);
  const queryFrequency = new Map<string, number>();
  for (const term of queryTerms) {
    queryFrequency.set(term, (queryFrequency.get(term) ?? 0) + 1);
  }

  for (const [term, qtf] of queryFrequency) {
    const list = idx.postings.get(term);
    if (!list) continue;
    const idf = Math.log(1 + (idx.n - list.length + 0.5) / (list.length + 0.5));
    const queryWeight = 1 + Math.log(qtf);
    for (const [id, tf] of list) {
      const norm = tf + k1 * (1 - b + (b * idx.len[id]) / idx.avg);
      scores.set(id, (scores.get(id) ?? 0) + queryWeight * (idf * tf * (k1 + 1)) / norm);
    }
  }
  return scores;
}