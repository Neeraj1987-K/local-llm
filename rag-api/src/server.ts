import fs from "node:fs/promises";
import { paths } from "./config";
import { env } from "./env";
import { createApp } from "./app";
import { reindex } from "./ingestion/indexer";
import { terminateOcr } from "./ingestion/readers/ocr";

await fs.mkdir(paths.uploads, { recursive: true }); // also creates the data folder

const server = createApp().listen(env.PORT, () => {
  console.log(`Server listening on ${env.PORT}`);
  console.log(`Data directory: ${paths.data}`);
});
void reindex(); // build or load the index in the background; /ask returns 503 until ready

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    server.close();
    await terminateOcr().catch(() => {});
    process.exit(0);
  });
}