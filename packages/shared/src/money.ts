export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new RangeError("Amount must be a non-negative finite number");
  }
  return Math.round(rupees * 100);
}

export function formatPaiseAsInr(paise: number): string {
  if (!Number.isInteger(paise)) {
    throw new RangeError("Paise amount must be an integer");
  }
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(rupees);
}

export function computeDiscountPercent(mrpPaise: number, sellingPricePaise: number): number {
  if (mrpPaise <= 0 || sellingPricePaise >= mrpPaise) {
    return 0;
  }
  return Math.round(((mrpPaise - sellingPricePaise) / mrpPaise) * 100);
}

// Tax-inclusive Indian retail MRP breakdown: extracts embedded GST component in paise.
export function extractInclusiveTaxPaise(totalPaise: number, taxRateBps: number): number {
  if (!Number.isInteger(totalPaise) || totalPaise < 0) {
    throw new RangeError("totalPaise must be a non-negative integer");
  }
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
    throw new RangeError("taxRateBps must be an integer between 0 and 10000");
  }
  if (taxRateBps === 0 || totalPaise === 0) {
    return 0;
  }
  return Math.round((totalPaise * taxRateBps) / (10000 + taxRateBps));
}
