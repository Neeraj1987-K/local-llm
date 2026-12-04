import type { JurisdictionMetadata } from "./rag/jurisdiction";

export type Chunk = { file: string; text: string } & JurisdictionMetadata;
export type Hit = {
  file: string;
  text: string;
  score: number;
  bm25?: number;
  jurisdiction?: JurisdictionMetadata;
};
export type Index = { chunks: Chunk[]; vecs: Float32Array; dim: number };
export type SourceRef = { file: string; score: number };