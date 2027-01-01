"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  LayoutDashboard,
  Package,
  ClipboardCheck,
  Building2,
  Users,
  ShoppingCart
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/seller", label: "Overview", icon: LayoutDashboard },
  { href: "/seller/products", label: "Products", icon: Package },
  { href: "/seller/onboarding", label: "Company Setup", icon: Building2 },
  { href: "/seller/orders", label: "Orders", icon: ShoppingCart },
  { href: "/seller/team", label: "Team", icon: Users }
];

export default function SellerLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-canvas md:flex">
      <aside className="border-b border-border bg-surface md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex h-14 items-center justify-between px-4 md:px-5">
          <Link href="/" className="text-base font-semibold tracking-tight text-ink">
            Genzify <span className="font-normal text-ink-muted">Seller</span>
          </Link>
          <ClipboardCheck className="h-4 w-4 text-primary md:hidden" strokeWidth={1.75} />
        </div>
        <nav aria-label="Seller navigation" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex shrink-0 items-center gap-2.5 rounded-[8px] px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-secondary text-primary"
                    : "text-ink-muted hover:bg-canvas hover:text-ink"
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.75} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
