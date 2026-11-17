import express from "express";
import helmet from "helmet";
import cors from "cors";
import { env } from "./env";
import { globalLimiter } from "./security/rateLimits";
import { errorHandler } from "./middleware/errorHandler";
import askRouter from "./routes/ask";
import adminRouter from "./routes/admin";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // set to the number of proxies in front of you (Codespaces: 1)
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || env.ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        cb(new Error("Origin not allowed"));
      },
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "Authorization"],
      exposedHeaders: ["X-Sources"],
      maxAge: 600,
    })
  );
  app.use(express.json({ limit: "10kb" }));
  app.use(globalLimiter);

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/ask", askRouter);
  app.use(adminRouter);

  app.use(errorHandler);
  return app;
}