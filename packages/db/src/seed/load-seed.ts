import "dotenv/config";
import { sql } from "drizzle-orm";
import { createDb, schema } from "../index.js";

/**
 * Bulk product seeder for k6 load testing and EXPLAIN ANALYZE verification.
 * Usage: SEED_COUNT=100000 npm --workspace @genzify/db run seed:load
 */
async function runLoadSeed(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");

  const total = Math.max(100, Number(process.env.SEED_COUNT ?? 100_000));
  const batchSize = 500;
  const handle = createDb(url, 4);

  try {
    const [seller] = await handle.db
      .insert(schema.users)
      .values({
        email: "load-seed-seller@genzify.local",
        name: "Load Seed Seller",
        role: "seller",
        emailVerified: true
      })
      .onConflictDoNothing()
      .returning();

    const [existingSeller] = seller
      ? [seller]
      : await handle.db.select().from(schema.users).limit(1);

    const [company] = await handle.db
      .insert(schema.companies)
      .values({
        legalName: "Load Test Retail Pvt Ltd",
        brandName: "Genzify Seed Co",
        slug: "genzify-seed-co",
        businessType: "private_limited",
        addressJson: { line1: "1 Load St", city: "Mumbai", state: "MH", pincode: "400001" },
        status: "approved",
        onboardingStep: 5
      })
      .onConflictDoNothing()
      .returning();

    const [existingCompany] = company
      ? [company]
      : await handle.db.select().from(schema.companies).limit(1);

    const categories = await handle.db.select().from(schema.categories);
    if (categories.length === 0 || !existingSeller || !existingCompany) {
      throw new Error("Run base seed first so categories exist");
    }

    const nouns = ["Milk", "Atta", "Rice", "Dal", "Oil", "Tea", "Coffee", "Mug", "Shirt", "Lamp"];
    const brands = ["FarmPure", "GrainCo", "DailyFresh", "UrbanCraft", "HomeLine"];

    for (let offset = 0; offset < total; offset += batchSize) {
      const count = Math.min(batchSize, total - offset);
      const batch = Array.from({ length: count }, (_, i) => {
        const n = offset + i + 1;
        const noun = nouns[n % nouns.length]!;
        const brand = brands[n % brands.length]!;
        const cat = categories[n % categories.length]!;
        const pricePaise = 4900 + (n % 200) * 1000;
        const title = `${brand} ${noun} Pack #${n}`;
        return {
          companyId: existingCompany.id,
          categoryId: cat.id,
          title,
          slug: `seed-${n}-${noun.toLowerCase()}`,
          description: `Seeded catalog item ${title} for load testing`,
          brand,
          attributes: {},
          taxRateBps: 500,
          status: "live",
          minPricePaise: pricePaise,
          hasInStock: n % 10 !== 0,
          searchTsv: sql`setweight(to_tsvector('english', ${title}), 'A') || setweight(to_tsvector('english', ${brand}), 'B')`
        };
      });

      await handle.db.insert(schema.products).values(batch).onConflictDoNothing();
    }

    console.log(`Load seed finished for target count ${total}.`);
  } finally {
    await handle.close();
  }
}

runLoadSeed().catch((err) => {
  console.error("Load seed failed:", err);
  process.exit(1);
});
