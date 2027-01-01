import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";
import type { SearchService } from "../search/service.js";

export interface ChatToolSet {
  searchProducts: (query: string) => Promise<Array<{ id: string; title: string; minPricePaise: number; hasInStock: boolean }>>;
  getMyOrderStatus: (sessionUserId: string) => Promise<Array<{ orderNumber: string; status: string; totalPaise: number }>>;
  getReturnPolicy: () => Promise<Array<{ title: string; body: string }>>;
  createSupportTicket: (input: {
    sessionUserId: string;
    subject: string;
    description: string;
    chatSessionId?: string | undefined;
  }) => Promise<{ id: string; status: string }>;
  searchFaqs: (query: string) => Promise<Array<{ title: string; body: string }>>;
}

export function createChatTools(db: AppDb, searchService: SearchService): ChatToolSet {
  return {
    searchProducts: async (query) => {
      const res = await searchService.search({ q: query, limit: 5 });
      return (res.rows as Array<{ id: string; title: string; minPricePaise: number; hasInStock: boolean }>).map((r) => ({
        id: r.id,
        title: r.title,
        minPricePaise: r.minPricePaise,
        hasInStock: r.hasInStock
      }));
    },
    // Always scoped strictly to sessionUserId from the verified server auth context.
    getMyOrderStatus: async (sessionUserId) => {
      return db
        .select({
          orderNumber: schema.orders.orderNumber,
          status: schema.orders.status,
          totalPaise: schema.orders.totalPaise
        })
        .from(schema.orders)
        .where(eq(schema.orders.buyerId, sessionUserId))
        .orderBy(desc(schema.orders.createdAt))
        .limit(5);
    },
    getReturnPolicy: async () => {
      return db
        .select({ title: schema.faqArticles.title, body: schema.faqArticles.body })
        .from(schema.faqArticles)
        .where(
          and(
            eq(schema.faqArticles.isPublished, true),
            or(
              eq(schema.faqArticles.category, "returns"),
              eq(schema.faqArticles.category, "refunds")
            )
          )
        )
        .limit(4);
    },
    createSupportTicket: async (input) => {
      const [ticket] = await db
        .insert(schema.supportTickets)
        .values({
          userId: input.sessionUserId,
          chatSessionId: input.chatSessionId ?? null,
          subject: input.subject.slice(0, 120),
          description: input.description.slice(0, 2000),
          status: "open"
        })
        .returning({ id: schema.supportTickets.id, status: schema.supportTickets.status });
      return ticket!;
    },
    searchFaqs: async (query) => {
      const terms = query
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 3)
        .slice(0, 4);
      if (terms.length === 0) return [];
      const matches = terms.flatMap((t) => [
        ilike(schema.faqArticles.title, `%${t}%`),
        ilike(schema.faqArticles.body, `%${t}%`)
      ]);
      return db
        .select({ title: schema.faqArticles.title, body: schema.faqArticles.body })
        .from(schema.faqArticles)
        .where(and(eq(schema.faqArticles.isPublished, true), or(...matches)))
        .limit(4);
    }
  };
}

export async function ensureSampleFaqsLoaded(db: AppDb, samples: Array<{ slug: string; category: string; title: string; body: string; isSample: boolean }>) {
  await db
    .insert(schema.faqArticles)
    .values(samples.map((s) => ({ ...s, isPublished: true })))
    .onConflictDoNothing();
}

export function isSoftDeletedCheck() {
  return isNull(schema.products.deletedAt);
}
