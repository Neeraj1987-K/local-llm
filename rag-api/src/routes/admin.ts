import { Router } from "express";
import multer from "multer";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { paths, fileTypes, limits, embedding } from "../config";
import { env } from "../env";
import { store, isReady } from "../rag/store";
import { reindex } from "../ingestion/indexer";
import { listFiles, hashBuffer, safeFileName, sniffOk } from "../ingestion/files";
import { requireAdmin } from "../security/auth";
import { adminFails } from "../security/rateLimits";
import { spentTodayUsd } from "../security/budget";

const router = Router();

// adminFails + requireAdmin are listed on every route as separate arguments (not as an array)
// so TypeScript can infer the types of req/res/next. They are per route, not router.use,
// so they never touch other routes mounted at "/".

router.get("/status", adminFails, requireAdmin, (_req, res) => {
  const counts = new Map<string, number>();
  for (const c of store.index.chunks) counts.set(c.file, (counts.get(c.file) ?? 0) + 1);
  res.json({
    ready: isReady(),
    indexing: store.indexing,
    chunks: store.index.chunks.length,
    files_indexed: counts.size,
    last_indexed: store.lastIndexed,
    last_error: store.lastError,
    models: { embed: embedding.model, chat: env.CLAUDE_MODEL },
    spent_today_usd: spentTodayUsd(),
  });
});

router.get("/files", adminFails, requireAdmin, async (_req, res, next) => {
  try {
    res.json({ files: (await listFiles()).map((p) => path.relative(paths.data, p)) });
  } catch (e) { next(e); }
});

router.post("/reindex", adminFails, requireAdmin, (req, res) => {
  if (store.indexing) return void res.status(409).json({ error: "Indexing already in progress." });
  void reindex(req.query.force === "true");
  res.status(202).json({ message: "Reindexing started. Poll /status." });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: limits.maxUploadMb * 1024 * 1024, files: limits.maxUploadFiles, fields: 0 },
});

// Auth runs BEFORE multer, so unauthenticated callers never get their upload parsed.
router.post(
  "/upload",
  adminFails,
  requireAdmin,
  upload.array("files", limits.maxUploadFiles),
  async (req, res, next) => {
    try {
      if (store.indexing) return void res.status(409).json({ error: "Indexing in progress; try again when it finishes." });
      await fs.mkdir(paths.uploads, { recursive: true });

      const saved: string[] = [], rejected: string[] = [], duplicates: string[] = [];
      for (const f of (req.files as Express.Multer.File[]) ?? []) {
        const { base, ext } = safeFileName(f.originalname);
        const label = `${base}${ext}`;
        if (!fileTypes.all.includes(ext) || !sniffOk(f.buffer, ext)) { rejected.push(label); continue; }

        const digest = hashBuffer(f.buffer);
        let target = path.join(paths.uploads, label);
        if (existsSync(target)) {
          if (hashBuffer(await fs.readFile(target)) === digest) { duplicates.push(label); continue; }
          target = path.join(paths.uploads, `${base}-${digest.slice(0, 8)}${ext}`);
        }
        await fs.writeFile(target, f.buffer, { flag: "wx", mode: 0o640 }); // never overwrite
        saved.push(path.basename(target));
      }
      if (saved.length) void reindex(false);
      res.status(202).json({
        saved,
        rejected_unsupported: rejected,
        duplicates,
        message: saved.length ? "Reindexing started." : "Nothing to index.",
      });
    } catch (e) { next(e); }
  }
);

export default router;