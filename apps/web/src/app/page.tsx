import Link from "next/link";
import { ShieldCheck, Store, ShoppingBag } from "lucide-react";
import { Card } from "@/components/ui/primitives";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-4 py-12 md:px-8">
      <div className="mb-8">
        <div className="inline-flex items-center gap-2 rounded-[6px] bg-secondary px-3 py-1 text-xs font-medium text-primary">
          Genzify
        </div>
        <h1 className="mt-3 text-[28px] font-semibold tracking-tight text-ink md:text-[34px]">
          Multi-vendor marketplace workspace
        </h1>
        <p className="mt-2 max-w-xl text-sm text-ink-muted md:text-base">
          Buyer storefront ships next in Phase 6. Seller and Admin workspaces are ready below.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-5">
          <ShoppingBag className="h-5 w-5 text-primary" strokeWidth={1.75} />
          <h2 className="mt-3 text-base font-semibold text-ink">Buyer Marketplace</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Mobile-first catalog, search, cart, and checkout coming in Phases 6–7.
          </p>
        </Card>

        <Link href="/seller" className="block focus-visible:rounded-[10px]">
          <Card className="h-full p-5 transition-colors hover:border-primary/40 hover:bg-secondary/30">
            <Store className="h-5 w-5 text-primary" strokeWidth={1.75} />
            <h2 className="mt-3 text-base font-semibold text-ink">Seller Dashboard</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Onboarding, products, stock alerts, and order fulfillment.
            </p>
          </Card>
        </Link>

        <Link href="/admin" className="block focus-visible:rounded-[10px]">
          <Card className="h-full p-5 transition-colors hover:border-primary/40 hover:bg-secondary/30">
            <ShieldCheck className="h-5 w-5 text-primary" strokeWidth={1.75} />
            <h2 className="mt-3 text-base font-semibold text-ink">Admin Operations</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Company verification, product approvals, diffs, and audit logs.
            </p>
          </Card>
        </Link>
      </div>
    </main>
  );
}
