import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@genzify/db";
import { createAppError, slugify } from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import type { ChatModelProvider } from "../../lib/gemini.js";
import { parseInput } from "../../lib/http.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { AppDb } from "../auth/repository.js";
import type { SearchService } from "../search/service.js";
import { runSupportChatGraph } from "./graph.js";
import { createChatTools } from "./tools.js";

const chatMessageSchema = z.object({
  sessionId: z.uuid().optional(),
  message: z.string().trim().min(1).max(1500)
});

const createTicketSchema = z.object({
  subject: z.string().trim().min(3).max(120),
  description: z.string().trim().min(5).max(2000),
  orderId: z.uuid().optional()
});

const faqSchema = z.object({
  title: z.string().trim().min(3).max(200),
  category: z.string().trim().min(2).max(60),
  body: z.string().trim().min(10).max(5000),
  isSample: z.boolean().default(false),
  isPublished: z.boolean().default(true)
});

export interface ChatRouteDeps {
  db: AppDb;
  searchService: SearchService;
  env: Pick<AppEnv, "JWT_ACCESS_SECRET" | "CHAT_DAILY_COST_CAP_USD" | "CHAT_RATE_LIMIT_PER_MIN">;
  llm?: ChatModelProvider | undefined;
}

export async function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDeps): Promise<void> {
  const { db, searchService, env, llm } = deps;
  const { requireAuth, requireRole } = createAuthHooks(env.JWT_ACCESS_SECRET);
  const tools = createChatTools(db, searchService);
  const costCapMicros = Math.round(env.CHAT_DAILY_COST_CAP_USD * 1_000_000);

  app.get("/api/v1/chat/sessions", { preHandler: [requireAuth] }, async (req) => {
    const sessions = await db
      .select()
      .from(schema.chatSessions)
      .where(eq(schema.chatSessions.userId, req.auth!.userId))
      .orderBy(desc(schema.chatSessions.updatedAt))
      .limit(20);
    return { data: { sessions }, requestId: String(req.id) };
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/chat/sessions/:id/messages",
    { preHandler: [requireAuth] },
    async (req) => {
      const [session] = await db
        .select()
        .from(schema.chatSessions)
        .where(
          and(
            eq(schema.chatSessions.id, req.params.id),
            eq(schema.chatSessions.userId, req.auth!.userId)
          )
        )
        .limit(1);
      if (!session) {
        throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Chat session not found" });
      }
      const messages = await db
        .select()
        .from(schema.chatMessages)
        .where(eq(schema.chatMessages.sessionId, session.id))
        .orderBy(desc(schema.chatMessages.createdAt))
        .limit(20);
      return { data: { messages: messages.reverse() }, requestId: String(req.id) };
    }
  );

  app.post("/api/v1/chat/messages", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(chatMessageSchema, req.body);
    const today = new Date().toISOString().slice(0, 10);

    const [usage] = await db
      .select()
      .from(schema.aiDailyUsage)
      .where(eq(schema.aiDailyUsage.day, today))
      .limit(1);
    if (usage && usage.estimatedCostMicrosUsd >= costCapMicros) {
      throw createAppError({
        code: "RATE_LIMITED",
        statusCode: 429,
        message: "Daily AI support budget reached. Please create a human support ticket."
      });
    }

    let sessionId = input.sessionId;
    if (!sessionId) {
      const [created] = await db
        .insert(schema.chatSessions)
        .values({ userId: req.auth!.userId, language: "en" })
        .returning();
      sessionId = created!.id;
    }

    const result = await runSupportChatGraph({
      sessionUserId: req.auth!.userId,
      chatSessionId: sessionId,
      userMessage: input.message,
      tools,
      llm
    });

    await db.insert(schema.chatMessages).values([
      {
        sessionId,
        role: "user",
        content: input.message,
        tokenCount: 0
      },
      {
        sessionId,
        role: "assistant",
        content: result.reply,
        sources: result.sources,
        tokenCount: result.outputTokens
      }
    ]);

    if (result.inputTokens > 0 || result.outputTokens > 0) {
      const estMicros = Math.ceil(result.inputTokens * 0.1 + result.outputTokens * 0.4);
      await db
        .insert(schema.aiDailyUsage)
        .values({
          day: today,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          estimatedCostMicrosUsd: estMicros
        })
        .onConflictDoUpdate({
          target: schema.aiDailyUsage.day,
          set: {
            inputTokens: sql`${schema.aiDailyUsage.inputTokens} + ${result.inputTokens}`,
            outputTokens: sql`${schema.aiDailyUsage.outputTokens} + ${result.outputTokens}`,
            estimatedCostMicrosUsd: sql`${schema.aiDailyUsage.estimatedCostMicrosUsd} + ${estMicros}`
          }
        });
    }

    return {
      data: {
        sessionId,
        reply: result.reply,
        language: result.language,
        intent: result.intent,
        sources: result.sources,
        ticketCreatedId: result.ticketCreatedId,
        handedOff: result.handedOff
      },
      requestId: String(req.id)
    };
  });

  app.post("/api/v1/chat/tickets", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(createTicketSchema, req.body);
    const ticket = await tools.createSupportTicket({
      sessionUserId: req.auth!.userId,
      subject: input.subject,
      description: input.description
    });
    reply.status(201).send({ data: { ticket }, requestId: String(req.id) });
  });

  // Admin FAQ CRUD
  app.get("/api/v1/admin/faqs", { preHandler: [requireRole("admin")] }, async (req) => {
    const faqs = await db.select().from(schema.faqArticles).orderBy(desc(schema.faqArticles.updatedAt));
    return { data: { faqs }, requestId: String(req.id) };
  });

  app.post("/api/v1/admin/faqs", { preHandler: [requireRole("admin")] }, async (req, reply) => {
    const input = parseInput(faqSchema, req.body);
    const [faq] = await db
      .insert(schema.faqArticles)
      .values({ ...input, slug: slugify(input.title) })
      .returning();
    reply.status(201).send({ data: { faq }, requestId: String(req.id) });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/v1/admin/faqs/:id",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const input = parseInput(faqSchema.partial(), req.body);
      const [faq] = await db
        .update(schema.faqArticles)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(schema.faqArticles.id, req.params.id))
        .returning();
      if (!faq) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "FAQ not found" });
      return { data: { faq }, requestId: String(req.id) };
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/admin/faqs/:id",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      await db.delete(schema.faqArticles).where(eq(schema.faqArticles.id, req.params.id));
      return { data: { deleted: true }, requestId: String(req.id) };
    }
  );
}
