import { describe, expect, it } from "vitest";
import { hasSellerPermission } from "./permissions.js";
import { createAppError, isAppError } from "./errors.js";

describe("permissions and app errors", () => {
  it("grants owners all permissions and restricts staff to assigned list", () => {
    expect(hasSellerPermission("owner", [], "team:manage")).toBe(true);
    expect(hasSellerPermission("staff", ["products:read"], "products:read")).toBe(true);
    expect(hasSellerPermission("staff", ["products:read"], "products:write")).toBe(false);
  });

  it("creates and detects typed app errors", () => {
    const err = createAppError({
      code: "NOT_FOUND",
      statusCode: 404,
      message: "Product not found"
    });
    expect(isAppError(err)).toBe(true);
    expect(err.statusCode).toBe(404);
    expect(isAppError(new Error("plain"))).toBe(false);
  });
});
