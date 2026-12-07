import type { JurisdictionMetadata } from "./rag/jurisdiction";

export type Chunk = {
  file: string;
  text: string;
  title?: string;
  heading?: string;
  page?: number;
  documentType?: string;
  documentDate?: string;
} & JurisdictionMetadata;
export type DocumentSummary = { file: string; text: string };
export type Hit = {
  file: string;
  text: string;
  score: number;
  bm25?: number;
  rerankScore?: number;
  title?: string;
  heading?: string;
  page?: number;
  documentType?: string;
  documentDate?: string;
  scope?: "central" | "central-fallback";
  jurisdiction?: JurisdictionMetadata;
};
export type Index = {
  chunks: Chunk[];
  vecs: Float32Array;
  dim: number;
  documents: DocumentSummary[];
  documentVecs: Float32Array;
};
export type SourceRef = { file: string; score: number; url: string; ids: number[] };