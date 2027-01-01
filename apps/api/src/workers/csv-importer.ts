import { parse } from "csv-parse/sync";
import { rupeesToPaise } from "@genzify/shared";

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

export interface ParsedCsvProductRow {
  row: number;
  title: string;
  description: string;
  brand: string;
  categorySlug: string;
  sku: string;
  size: string | null;
  color: string | null;
  mrpPaise: number;
  sellingPricePaise: number;
  taxRateBps: number;
  stock: number;
}

export interface CsvPreviewResult {
  totalRows: number;
  validRows: ParsedCsvProductRow[];
  errorRows: number;
  rowErrors: CsvRowError[];
}

const REQUIRED_COLUMNS = [
  "title",
  "brand",
  "category_slug",
  "sku",
  "mrp_rupees",
  "selling_price_rupees",
  "stock"
] as const;

export function previewProductCsv(
  csvText: string,
  validCategorySlugs: ReadonlySet<string>
): CsvPreviewResult {
  const records = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true
  }) as Record<string, string>[];

  const validRows: ParsedCsvProductRow[] = [];
  const rowErrors: CsvRowError[] = [];
  const seenSkus = new Set<string>();

  if (records.length === 0) {
    return { totalRows: 0, validRows: [], errorRows: 0, rowErrors: [] };
  }

  const firstKeys = Object.keys(records[0] ?? {});
  for (const col of REQUIRED_COLUMNS) {
    if (!firstKeys.includes(col)) {
      rowErrors.push({ row: 1, field: col, message: `Missing required CSV column: ${col}` });
    }
  }
  if (rowErrors.length > 0) {
    return {
      totalRows: records.length,
      validRows: [],
      errorRows: records.length,
      rowErrors
    };
  }

  for (let i = 0; i < records.length; i++) {
    const raw = records[i] ?? {};
    const rowNum = i + 2; // 1-based including header row
    const errorsBefore = rowErrors.length;

    const title = (raw.title ?? "").trim();
    const description = (raw.description ?? "").trim() || title;
    const brand = (raw.brand ?? "").trim();
    const categorySlug = (raw.category_slug ?? "").trim().toLowerCase();
    const sku = (raw.sku ?? "").trim().toUpperCase();
    const size = (raw.size ?? "").trim() || null;
    const color = (raw.color ?? "").trim() || null;
    const mrpNum = Number(raw.mrp_rupees);
    const sellingNum = Number(raw.selling_price_rupees);
    const taxPercentNum = raw.tax_rate_percent ? Number(raw.tax_rate_percent) : 18;
    const stockNum = Number(raw.stock);

    if (title.length < 2) {
      rowErrors.push({ row: rowNum, field: "title", message: "Title must be at least 2 characters" });
    }
    if (brand.length < 1) {
      rowErrors.push({ row: rowNum, field: "brand", message: "Brand is required" });
    }
    if (!validCategorySlugs.has(categorySlug)) {
      rowErrors.push({
        row: rowNum,
        field: "category_slug",
        message: `Unknown category slug: ${categorySlug || "(empty)"}`
      });
    }
    if (sku.length < 2) {
      rowErrors.push({ row: rowNum, field: "sku", message: "SKU must be at least 2 characters" });
    } else if (seenSkus.has(sku)) {
      rowErrors.push({ row: rowNum, field: "sku", message: `Duplicate SKU in file: ${sku}` });
    }
    if (!Number.isFinite(mrpNum) || mrpNum <= 0) {
      rowErrors.push({ row: rowNum, field: "mrp_rupees", message: "MRP must be a positive number" });
    }
    if (!Number.isFinite(sellingNum) || sellingNum <= 0) {
      rowErrors.push({
        row: rowNum,
        field: "selling_price_rupees",
        message: "Selling price must be a positive number"
      });
    } else if (Number.isFinite(mrpNum) && sellingNum > mrpNum) {
      rowErrors.push({
        row: rowNum,
        field: "selling_price_rupees",
        message: "Selling price cannot exceed MRP"
      });
    }
    if (!Number.isFinite(taxPercentNum) || taxPercentNum < 0 || taxPercentNum > 100) {
      rowErrors.push({
        row: rowNum,
        field: "tax_rate_percent",
        message: "Tax rate must be between 0 and 100"
      });
    }
    if (!Number.isInteger(stockNum) || stockNum < 0) {
      rowErrors.push({
        row: rowNum,
        field: "stock",
        message: "Stock must be a non-negative integer"
      });
    }

    if (rowErrors.length === errorsBefore) {
      seenSkus.add(sku);
      validRows.push({
        row: rowNum,
        title,
        description,
        brand,
        categorySlug,
        sku,
        size,
        color,
        mrpPaise: rupeesToPaise(mrpNum),
        sellingPricePaise: rupeesToPaise(sellingNum),
        taxRateBps: Math.round(taxPercentNum * 100),
        stock: stockNum
      });
    }
  }

  return {
    totalRows: records.length,
    validRows,
    errorRows: records.length - validRows.length,
    rowErrors
  };
}
