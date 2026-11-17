import express from "express";
import helmet from "helmet";
import cors from "cors";
import path from "node:path";
import type { IncomingHttpHeaders } from "node:http";
import { env } from "./env";
import { globalLimiter } from "./security/rateLimits";
import { errorHandler } from "./middleware/errorHandler";
import askRouter from "./routes/ask";
import adminRouter from "./routes/admin";

/** Allow listed origins, plus the server's own origin (so the bundled UI can call the API). */
function isAllowedOrigin(origin: string, headers: IncomingHttpHeaders): boolean {
  if (env.ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const originHost = new URL(origin).host;
    const forwarded = String(headers["x-forwarded-host"] ?? "").split(",")[0].trim();
    return originHost === headers.host || (forwarded !== "" && originHost === forwarded);
  } catch {
    return false;
  }
}

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // set to the number of proxies in front of you (Codespaces: 1)
  app.use(helmet()); // default CSP blocks inline scripts, which is why the UI uses separate .js files
  app.use(
    cors((req, cb) => {
      const origin = req.headers.origin;
      if (!origin || isAllowedOrigin(origin, req.headers)) {
        return cb(null, {
          origin: true,
          methods: ["GET", "POST"],
          allowedHeaders: ["Content-Type", "Authorization"],
          exposedHeaders: ["X-Sources"],
          maxAge: 600,
        });
      }
      cb(new Error("Origin not allowed"));
    })
  );
  app.use(express.json({ limit: "10kb" }));
  app.use(globalLimiter);

  // UI: / -> index.html, /admin -> admin.html
  app.use(express.static(path.resolve("public"), { extensions: ["html"], index: "index.html" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/ask", askRouter);
  app.use(adminRouter);

  app.use(errorHandler);
  return app;
}