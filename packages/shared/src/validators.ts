const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
const UDYAM_REGEX = /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export function normalizeUpper(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidGstin(value: string): boolean {
  return GSTIN_REGEX.test(normalizeUpper(value));
}

export function isValidPan(value: string): boolean {
  return PAN_REGEX.test(normalizeUpper(value));
}

export function isValidCin(value: string): boolean {
  return CIN_REGEX.test(normalizeUpper(value));
}

export function isValidUdyam(value: string): boolean {
  return UDYAM_REGEX.test(normalizeUpper(value));
}

export function isValidRegistrationId(
  type: "gstin" | "cin" | "udyam",
  value: string
): boolean {
  switch (type) {
    case "gstin":
      return isValidGstin(value);
    case "cin":
      return isValidCin(value);
    case "udyam":
      return isValidUdyam(value);
  }
}

export function isValidIfsc(value: string): boolean {
  return IFSC_REGEX.test(normalizeUpper(value));
}

export function isValidPincode(value: string): boolean {
  return PINCODE_REGEX.test(value.trim());
}

export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}
