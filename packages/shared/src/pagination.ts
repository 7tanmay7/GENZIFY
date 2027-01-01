export const MAX_PAGE_SIZE = 50;
export const DEFAULT_PAGE_SIZE = 20;

export interface CursorPayload {
  sortValue: string | number;
  id: string;
}

export function clampPageSize(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_PAGE_SIZE;
  }
  const intVal = Math.trunc(raw);
  if (intVal < 1) {
    return 1;
  }
  return Math.min(intVal, MAX_PAGE_SIZE);
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("sortValue" in parsed) ||
      !("id" in parsed)
    ) {
      return null;
    }
    const { sortValue, id } = parsed as { sortValue: unknown; id: unknown };
    if (
      (typeof sortValue !== "string" && typeof sortValue !== "number") ||
      typeof id !== "string" ||
      id.length === 0
    ) {
      return null;
    }
    return { sortValue, id };
  } catch {
    return null;
  }
}

export function buildPageMeta<T extends { id: string }>(
  items: T[],
  limit: number,
  getSortValue: (item: T) => string | number
): { rows: T[]; nextCursor: string | null; hasMore: boolean } {
  const hasMore = items.length > limit;
  const rows = hasMore ? items.slice(0, limit) : items;
  const last = rows[rows.length - 1];
  const nextCursor =
    hasMore && last ? encodeCursor({ sortValue: getSortValue(last), id: last.id }) : null;
  return { rows, nextCursor, hasMore };
}
