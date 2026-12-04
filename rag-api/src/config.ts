import "dotenv/config";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? "./data";

export const paths = {
  data: DATA_DIR,
  uploads: path.join(DATA_DIR, "uploads"),
  cacheDir: "./cache",
  cacheMeta: "./cache/index.json",
  cacheVecs: "./cache/vecs.bin",
  textCache: "./.text_cache",
  tessdata: "./tessdata",
  modelCache: "./.models",
};

const TEXT = [".txt", ".md", ".csv"];
const IMAGE = [".png", ".jpg", ".jpeg", ".bmp", ".webp"]; // TIFF unsupported: convert first
const PDF = [".pdf"];
export const fileTypes = { text: TEXT, image: IMAGE, pdf: PDF, all: [...TEXT, ...IMAGE, ...PDF] };

export const indexing = {
  chunkSize: 1200,      // characters; the embedder reads ~512 tokens, so keep this modest
  overlap: 150,
  ocrDpi: 150,
  ocrLang: "eng",
  minTextPerPage: 30,   // fewer characters than this on a PDF page => treat as scanned
  maxPdfPages: 300,
};

export const embedding = {
  model: "Xenova/bge-small-en-v1.5", // 384 dimensions, English
  queryPrefix: "Represent this sentence for searching relevant passages: ",
  batchSize: 16,
};

export const retrieval = {
  topK: 10,
  maxTopK: 14,
  minScore: 0.3, // cosine floor, loosened so indirect questions aren't cut off; tune with /debug/search
};

export const claude = {
  maxOutputTokens: 600,
  timeoutMs: 60_000,
  rewriteModel: "claude-haiku-5-5", // cheap model used only to rewrite search queries
  // Haiku 5.5 prices per token. If you switch CLAUDE_MODEL, update both.
  priceInPerToken: 0.1 / 1_000_000,
  priceOutPerToken: 0.5 / 1_000_000,
};

export const limits = {
  maxConcurrent: 5,
  maxUploadMb: 15,
  maxUploadFiles: 5,
  maxQuestionChars: 500,
};