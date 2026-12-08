import "dotenv/config";
import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { PrismaClient } from "./generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default("127.0.0.1"),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  INTERNAL_API_SECRET: z.string().min(32),
});
const env = envSchema.parse(process.env);
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, max: 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
const prisma = new PrismaClient({ adapter });
const app = Fastify({ logger: true, trustProxy: env.NODE_ENV === "production" });

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const userIdOf = (request: FastifyRequest) => (request as FastifyRequest & { userId: string }).userId;
const emailSchema = z.string().trim().email().max(254).transform((v) => v.toLowerCase());
const passwordSchema = z.string().min(10).max(128);

await app.register(helmet);
await app.register(cors, {
  credentials: true,
  origin: env.FRONTEND_ORIGIN,
});
await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });

app.get("/health", async () => ({ status: "ok", service: "equa-backend", timestamp: new Date().toISOString() }));

app.addHook("preHandler", async (request, reply) => {
  if (!request.url.startsWith("/api/v1/")) return;
  if (request.headers["x-equa-service-secret"] !== env.INTERNAL_API_SECRET) {
    return reply.code(401).send({ error: "Unauthorized service" });
  }
  const publicAuth = request.url.startsWith("/api/v1/auth/register") || request.url.startsWith("/api/v1/auth/login");
  if (publicAuth) return;
  const authorization = request.headers.authorization;
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return reply.code(401).send({ error: "Authentication required" });
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { userId: true, expiresAt: true },
  });
  if (!session || session.expiresAt <= new Date()) {
    if (session) await prisma.session.delete({ where: { tokenHash: hashToken(token) } });
    return reply.code(401).send({ error: "Session expired" });
  }
  (request as FastifyRequest & { userId: string }).userId = session.userId;
});

app.post("/api/v1/auth/register", async (request, reply) => {
  const input = z.object({
    email: emailSchema,
    password: passwordSchema,
    name: z.string().trim().min(1).max(80).optional(),
    locale: z.enum(["ru", "en"]).default("ru"),
  }).strict().parse(request.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) return reply.code(409).send({ error: "An account with this email already exists" });
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash: await bcrypt.hash(input.password, 12),
      name: input.name,
      locale: input.locale,
    },
    select: { id: true, email: true, name: true, locale: true },
  });
  const token = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: {
    tokenHash: hashToken(token),
    userId: user.id,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  }});
  return reply.code(201).send({ token, user });
});

app.post("/api/v1/auth/login", async (request, reply) => {
  const input = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict().parse(request.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    return reply.code(401).send({ error: "Invalid email or password" });
  }
  const token = randomBytes(32).toString("base64url");
  await prisma.session.create({ data: {
    tokenHash: hashToken(token),
    userId: user.id,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  }});
  return reply.send({ token, user: { id: user.id, email: user.email, name: user.name, locale: user.locale } });
});

app.get("/api/v1/auth/me", async (request) => {
  return prisma.user.findUnique({
    where: { id: userIdOf(request) },
    select: { id: true, email: true, name: true, locale: true },
  });
});

app.post("/api/v1/auth/logout", async (request) => {
  const token = request.headers.authorization?.slice(7) ?? "";
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  return { ok: true };
});


app.post("/api/v1/habits/:id/check-in", async (request, reply) => {
  const { id } = request.params as { id: string };
  const habit = await prisma.habit.findFirst({ where: { id, userId: userIdOf(request) }, select: { id: true } });
  if (!habit) return reply.code(404).send({ error: "Habit not found" });
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  return prisma.habitEntry.upsert({
    where: { habitId_date: { habitId: id, date } },
    create: { habitId: id, date, completed: true },
    update: { completed: true },
  });
});

const resources = {
  goals: { delegate: "goal", fields: ["title", "description", "status", "targetDate", "progress"] },
  tasks: { delegate: "task", fields: ["title", "description", "status", "priority", "dueDate", "completedAt", "goalId", "projectId"] },
  projects: { delegate: "project", fields: ["name", "description", "status", "startDate", "targetDate"] },
  habits: { delegate: "habit", fields: ["title", "description", "cadence", "isArchived"] },
  ideas: { delegate: "idea", fields: ["title", "content", "status"] },
  notes: { delegate: "note", fields: ["title", "content"] },
  learning: { delegate: "learningItem", fields: ["title", "kind", "url", "notes", "status", "completedAt"] },
  events: { delegate: "calendarEvent", fields: ["title", "description", "startsAt", "endsAt", "allDay"] },
  time: { delegate: "timeEntry", fields: ["title", "startedAt", "endedAt", "durationSec", "category"] },
} as const;

type ResourceName = keyof typeof resources;
const resourceName = z.enum(["goals", "tasks", "projects", "habits", "ideas", "notes", "learning", "events", "time"]);
const getResource = (name: string) => {
  const parsed = resourceName.safeParse(name);
  if (!parsed.success) return null;
  const config = resources[parsed.data];
  return { config, model: (prisma as any)[config.delegate] };
};
const cleanInput = (body: unknown, fields: readonly string[], partial = false) => {
  const object = z.record(z.string(), z.unknown()).parse(body);
  const allowed = new Set(fields);
  const data = Object.fromEntries(Object.entries(object).filter(([key]) => allowed.has(key)));
  if (Object.keys(data).length === 0) throw new Error("No writable fields supplied");
  return data;
};

app.get("/api/v1/:resource", async (request, reply) => {
  const { resource } = request.params as { resource: string };
  const target = getResource(resource);
  if (!target) return reply.code(404).send({ error: "Resource not found" });
  const query = request.query as { limit?: string; cursor?: string };
  const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 200);
  return target.model.findMany({
    where: { userId: userIdOf(request) },
    orderBy: { createdAt: "desc" },
    take: limit,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
});

app.post("/api/v1/:resource", async (request, reply) => {
  const { resource } = request.params as { resource: string };
  const target = getResource(resource);
  if (!target) return reply.code(404).send({ error: "Resource not found" });
  const data = cleanInput(request.body, target.config.fields);
  const created = await target.model.create({ data: { ...data, userId: userIdOf(request) } });
  return reply.code(201).send(created);
});

app.patch("/api/v1/:resource/:id", async (request, reply) => {
  const { resource, id } = request.params as { resource: string; id: string };
  const target = getResource(resource);
  if (!target) return reply.code(404).send({ error: "Resource not found" });
  const data = cleanInput(request.body, target.config.fields, true);
  const result = await target.model.updateMany({ where: { id, userId: userIdOf(request) }, data });
  if (!result.count) return reply.code(404).send({ error: "Record not found" });
  return target.model.findFirst({ where: { id, userId: userIdOf(request) } });
});

app.delete("/api/v1/:resource/:id", async (request, reply) => {
  const { resource, id } = request.params as { resource: string; id: string };
  const target = getResource(resource);
  if (!target) return reply.code(404).send({ error: "Resource not found" });
  const result = await target.model.deleteMany({ where: { id, userId: userIdOf(request) } });
  if (!result.count) return reply.code(404).send({ error: "Record not found" });
  return reply.code(204).send();
});

app.get("/api/v1/dashboard", async (request) => {
  const userId = userIdOf(request);
  const [projectsActive, projectsCompleted, tasksCompleted, goalsActive, habitsActive, timeEntries, upcoming] = await Promise.all([
    prisma.project.count({ where: { userId, status: "active" } }),
    prisma.project.count({ where: { userId, status: "completed" } }),
    prisma.task.count({ where: { userId, status: "completed" } }),
    prisma.goal.count({ where: { userId, status: "active" } }),
    prisma.habit.count({ where: { userId, isArchived: false } }),
    prisma.timeEntry.findMany({ where: { userId, startedAt: { gte: new Date(Date.now() - 7 * 86400000) } }, orderBy: { startedAt: "asc" } }),
    prisma.calendarEvent.findMany({ where: { userId, startsAt: { gte: new Date() } }, orderBy: { startsAt: "asc" }, take: 5 }),
  ]);
  const totalFocusSeconds = timeEntries.reduce((sum, entry) => sum + entry.durationSec, 0);
  return {
    projectsActive, projectsCompleted, tasksCompleted, goalsActive, habitsActive,
    focusSecondsThisWeek: totalFocusSeconds,
    timeEntries,
    upcoming,
  };
});

app.setErrorHandler((error, _request, reply) => {
  app.log.error(error);
  const status = error instanceof z.ZodError ? 400 :
    typeof error === "object" && error !== null && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
  const message = error instanceof Error ? error.message : "Bad request";
  reply.code(status).send({ error: status < 500 ? message : "Internal server error" });
});

const close = async () => { await app.close(); await prisma.$disconnect(); };
process.on("SIGINT", () => void close().then(() => process.exit(0)));
process.on("SIGTERM", () => void close().then(() => process.exit(0)));

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (error) {
  app.log.error(error);
  await prisma.$disconnect();
  process.exit(1);
}

