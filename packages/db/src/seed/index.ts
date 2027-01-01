import "dotenv/config";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, schema } from "../index.js";

const DEFAULT_CATEGORIES = [
  { name: "Groceries", slug: "groceries", sortOrder: 1 },
  { name: "Dairy & Fresh", slug: "dairy-fresh", sortOrder: 2 },
  { name: "Staples", slug: "staples", sortOrder: 3 },
  { name: "Snacks & Beverages", slug: "snacks-beverages", sortOrder: 4 },
  { name: "Home & Kitchen", slug: "home-kitchen", sortOrder: 5 },
  { name: "Apparel", slug: "apparel", sortOrder: 6 },
  { name: "Electronics", slug: "electronics", sortOrder: 7 },
  { name: "Personal Care", slug: "personal-care", sortOrder: 8 }
];

const DEFAULT_SYNONYMS = [
  { term: "doodh", canonicalTerms: ["milk", "dairy"], lang: "hinglish" },
  { term: "atta", canonicalTerms: ["wheat flour", "flour"], lang: "hinglish" },
  { term: "chawal", canonicalTerms: ["rice", "basmati"], lang: "hinglish" },
  { term: "dal", canonicalTerms: ["lentils", "pulses"], lang: "hinglish" },
  { term: "tel", canonicalTerms: ["oil", "cooking oil"], lang: "hinglish" },
  { term: "chini", canonicalTerms: ["sugar"], lang: "hinglish" },
  { term: "namak", canonicalTerms: ["salt"], lang: "hinglish" },
  { term: "dahi", canonicalTerms: ["curd", "yogurt"], lang: "hinglish" },
  { term: "paneer", canonicalTerms: ["cottage cheese", "paneer"], lang: "hinglish" },
  { term: "sabzi", canonicalTerms: ["vegetables", "fresh produce"], lang: "hinglish" }
];

async function runSeed(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");

  const handle = createDb(url, 2);
  try {
    await handle.db.insert(schema.categories).values(DEFAULT_CATEGORIES).onConflictDoNothing();
    await handle.db.insert(schema.searchSynonyms).values(DEFAULT_SYNONYMS).onConflictDoNothing();

    const dir = dirname(fileURLToPath(import.meta.url));
    const rawFaqs = await readFile(resolve(dir, "./faqs.sample.json"), "utf8");
    const faqs = JSON.parse(rawFaqs) as Array<{
      slug: string;
      category: string;
      title: string;
      body: string;
      isSample: boolean;
    }>;
    await handle.db
      .insert(schema.faqArticles)
      .values(faqs.map((f) => ({ ...f, isPublished: true })))
      .onConflictDoNothing();

    console.log(`Seeded ${DEFAULT_CATEGORIES.length} categories, ${DEFAULT_SYNONYMS.length} synonyms, and ${faqs.length} sample FAQs.`);
  } finally {
    await handle.close();
  }
}

runSeed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
