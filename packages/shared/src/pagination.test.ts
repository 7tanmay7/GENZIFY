import { describe, expect, it } from "vitest";
import {
  buildPageMeta,
  clampPageSize,
  decodeCursor,
  encodeCursor,
  MAX_PAGE_SIZE
} from "./pagination.js";

describe("pagination helpers", () => {
  it("clamps page size between 1 and MAX_PAGE_SIZE", () => {
    expect(clampPageSize(undefined)).toBe(20);
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(10)).toBe(10);
    expect(clampPageSize(250)).toBe(MAX_PAGE_SIZE);
  });

  it("round-trips cursors and rejects invalid ones", () => {
    const encoded = encodeCursor({ sortValue: "2027-01-01T00:00:00Z", id: "abc-123" });
    expect(decodeCursor(encoded)).toEqual({ sortValue: "2027-01-01T00:00:00Z", id: "abc-123" });
    expect(decodeCursor("not-valid-base64")).toBeNull();
    expect(decodeCursor(Buffer.from("{}").toString("base64url"))).toBeNull();
  });

  it("builds page meta using limit + 1 lookahead", () => {
    const items = [
      { id: "1", score: 10 },
      { id: "2", score: 20 },
      { id: "3", score: 30 }
    ];
    const page = buildPageMeta(items, 2, (i) => i.score);
    expect(page.rows).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(decodeCursor(page.nextCursor ?? "")).toEqual({ sortValue: 20, id: "2" });

    const lastPage = buildPageMeta(items.slice(0, 2), 2, (i) => i.score);
    expect(lastPage.hasMore).toBe(false);
    expect(lastPage.nextCursor).toBeNull();
  });
});
