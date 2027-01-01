export const USER_ROLES = ["buyer", "seller", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SELLER_PERMISSIONS = [
  "products:read",
  "products:write",
  "inventory:write",
  "orders:read",
  "orders:write",
  "company:read",
  "company:write",
  "team:manage"
] as const;

export type SellerPermission = (typeof SELLER_PERMISSIONS)[number];

export function hasSellerPermission(
  memberRole: "owner" | "staff",
  assignedPermissions: readonly string[],
  required: SellerPermission
): boolean {
  if (memberRole === "owner") {
    return true;
  }
  return assignedPermissions.includes(required);
}
