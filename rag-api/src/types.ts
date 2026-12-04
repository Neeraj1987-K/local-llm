export type Chunk = { file: string; text: string };
export type Hit = { file: string; text: string; score: number; bm25?: number };
export type Index = { chunks: Chunk[]; vecs: Float32Array; dim: number };
export type SourceRef = { file: string; score: number };