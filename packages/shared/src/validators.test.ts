import { describe, expect, it } from "vitest";
import {
  isValidCin,
  isValidGstin,
  isValidIfsc,
  isValidPan,
  isValidPincode,
  isValidRegistrationId,
  isValidUdyam,
  slugify
} from "./validators.js";

describe("Indian business and format validators", () => {
  it("validates GSTIN, PAN, CIN, Udyam, IFSC, and pincode", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("invalid")).toBe(false);

    expect(isValidPan("AAPFU0939F")).toBe(true);
    expect(isValidPan("1234567890")).toBe(false);

    expect(isValidCin("U72900MH2020PTC123456")).toBe(true);
    expect(isValidCin("X72900MH2020PTC123456")).toBe(false);

    expect(isValidUdyam("UDYAM-MH-01-0012345")).toBe(true);
    expect(isValidUdyam("UDYAM-1-2-3")).toBe(false);

    expect(isValidRegistrationId("gstin", "27aapfu0939f1zv")).toBe(true);
    expect(isValidRegistrationId("cin", "U72900MH2020PTC123456")).toBe(true);
    expect(isValidRegistrationId("udyam", "UDYAM-MH-01-0012345")).toBe(true);

    expect(isValidIfsc("HDFC0001234")).toBe(true);
    expect(isValidIfsc("HDFC1001234")).toBe(false);

    expect(isValidPincode("400001")).toBe(true);
    expect(isValidPincode("000001")).toBe(false);
  });

  it("slugifies titles cleanly", () => {
    expect(slugify("Organic Whole Wheat Atta 5kg!")).toBe("organic-whole-wheat-atta-5kg");
    expect(slugify("  Fresh -- Milk  ")).toBe("fresh-milk");
  });
});
