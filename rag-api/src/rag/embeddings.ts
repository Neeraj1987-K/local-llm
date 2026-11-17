import { pipeline, env as hf } from "@huggingface/transformers";
import { embedding, paths } from "../config";

hf.cacheDir = paths.modelCache; // model downloads once, then runs offline from here

let extractor: Promise<any> | null = null;
const getExtractor = () => (extractor ??= pipeline("feature-extraction", embedding.model));

async function run(texts: string[]): Promise<number[][]> {
  const ex = await getExtractor();
  const out = await ex(texts, { pooling: "cls", normalize: true }); // normalized => dot product = cosine
  return out.tolist() as number[][];
}

export async function embedQuery(question: string): Promise<number[]> {
  return (await run([embedding.queryPrefix + question]))[0];
}

export async function embedDocuments(
  texts: string[],
  onProgress?: (done: number, total: number) => void
): Promise<number[][]> {
  const all: number[][] = [];
  for (let i = 0; i < texts.length; i += embedding.batchSize) {
    all.push(...(await run(texts.slice(i, i + embedding.batchSize))));
    onProgress?.(Math.min(i + embedding.batchSize, texts.length), texts.length);
  }
  return all;
}

export const warmUp = async () => { await embedQuery("warm up"); };