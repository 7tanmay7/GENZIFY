import { describe, expect, it } from "vitest";
import {
  computeDiscountPercent,
  extractInclusiveTaxPaise,
  formatPaiseAsInr,
  rupeesToPaise
} from "./money.js";

describe("money helpers", () => {
  it("converts rupees to integer paise", () => {
    expect(rupeesToPaise(499)).toBe(49900);
    expect(rupeesToPaise(19.99)).toBe(1999);
    expect(rupeesToPaise(0)).toBe(0);
  });

  it("rejects negative or non-finite rupees", () => {
    expect(() => rupeesToPaise(-1)).toThrow(RangeError);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
  });

  it("formats paise as INR currency", () => {
    expect(formatPaiseAsInr(49900)).toBe("₹499");
    expect(formatPaiseAsInr(49950)).toBe("₹499.50");
    expect(() => formatPaiseAsInr(10.5)).toThrow(RangeError);
  });

  it("computes discount percentage safely", () => {
    expect(computeDiscountPercent(10000, 7500)).toBe(25);
    expect(computeDiscountPercent(10000, 10000)).toBe(0);
    expect(computeDiscountPercent(0, 0)).toBe(0);
  });

  it("extracts tax-inclusive GST component in paise", () => {
    expect(extractInclusiveTaxPaise(11800, 1800)).toBe(1800);
    expect(extractInclusiveTaxPaise(10500, 500)).toBe(500);
    expect(extractInclusiveTaxPaise(5000, 0)).toBe(0);
    expect(() => extractInclusiveTaxPaise(-10, 1800)).toThrow(RangeError);
    expect(() => extractInclusiveTaxPaise(100, 15000)).toThrow(RangeError);
  });
});
