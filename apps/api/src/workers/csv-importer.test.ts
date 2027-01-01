import { describe, expect, it } from "vitest";
import { previewProductCsv } from "./csv-importer.js";

describe("bulk CSV product importer preview", () => {
  const validCategories = new Set(["groceries", "apparel"]);

  it("parses valid rows into paise and reports row-by-row errors for bad rows", () => {
    const csv = [
      "title,brand,category_slug,sku,mrp_rupees,selling_price_rupees,tax_rate_percent,stock",
      "Whole Wheat Atta 5kg,Aashirvaad,groceries,ATTA-5KG-01,299,259,5,40",
      "Overpriced Rice,BrandX,groceries,RICE-01,100,150,5,10",
      "Unknown Cat Shirt,Zara,unknown-cat,SHIRT-01,999,799,12,5",
      "Duplicate Atta,Aashirvaad,groceries,ATTA-5KG-01,299,250,5,20",
      "Negative Stock Dal,Tata,groceries,DAL-01,180,160,5,-2"
    ].join("\n");

    const result = previewProductCsv(csv, validCategories);
    expect(result.totalRows).toBe(5);
    expect(result.validRows).toHaveLength(1);
    expect(result.errorRows).toBe(4);
    expect(result.validRows[0]?.mrpPaise).toBe(29900);
    expect(result.validRows[0]?.sellingPricePaise).toBe(25900);
    expect(result.validRows[0]?.taxRateBps).toBe(500);

    expect(result.rowErrors.some((e) => e.row === 3 && e.field === "selling_price_rupees")).toBe(true);
    expect(result.rowErrors.some((e) => e.row === 4 && e.field === "category_slug")).toBe(true);
    expect(result.rowErrors.some((e) => e.row === 5 && e.field === "sku")).toBe(true);
    expect(result.rowErrors.some((e) => e.row === 6 && e.field === "stock")).toBe(true);
  });

  it("reports missing required columns clearly", () => {
    const csv = "title,brand\nMilk,Amul";
    const result = previewProductCsv(csv, validCategories);
    expect(result.validRows).toHaveLength(0);
    expect(result.rowErrors.some((e) => e.field === "sku")).toBe(true);
  });
});
