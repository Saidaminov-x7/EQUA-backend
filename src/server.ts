import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("0.0.0.0"),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:3000"),
});
const env = envSchema.parse(process.env);
const app = Fastify({ logger: true, trustProxy: env.NODE_ENV === "production" });

await app.register(helmet);
await app.register(cors, {
  credentials: true,
  origin: env.NODE_ENV === "production"
    ? [env.FRONTEND_ORIGIN]
    : [env.FRONTEND_ORIGIN, "http://localhost:3000"],
});
await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

app.get("/health", async () => ({
  status: "ok",
  service: "equa-backend",
  timestamp: new Date().toISOString(),
}));

app.get("/api/v1", async () => ({
  name: "EQUA API",
  version: "1.0.0",
  status: "ready",
}));

app.setErrorHandler((error, _request, reply) => {
  app.log.error(error);
  const statusCode =
    typeof error === "object" && error !== null &&
    "statusCode" in error && typeof error.statusCode === "number"
      ? error.statusCode
      : 500;
  const message = error instanceof Error ? error.message : "Internal server error";
  reply.status(statusCode).send({
    error: statusCode < 500 ? message : "Internal server error",
  });
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}