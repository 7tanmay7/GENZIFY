"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search, MapPin, ShieldCheck, Store } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { ProductCard, type CatalogProductCard } from "@/components/buyer/product-card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
}

export default function BuyerHomePage() {
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState("");
  const [cartQty, setCartQty] = useState<Record<string, number>>({});

  const categories = useQuery({
    queryKey: ["public-categories"],
    queryFn: () => apiFetch<{ categories: CategoryRow[] }>("/api/v1/categories")
  });

  const products = useQuery({
    queryKey: ["public-products-home"],
    queryFn: () => apiFetch<CatalogProductCard[]>("/api/v1/products?limit=20")
  });

  const totalItems = Object.values(cartQty).reduce((sum, n) => sum + n, 0);

  return (
    <div className="min-h-screen bg-canvas pb-24">
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4 md:px-6">
          <div className="flex items-center justify-between gap-4">
            <Link href="/" className="text-lg font-bold tracking-tight text-primary">
              Genzify
            </Link>
            <div className="hidden items-center gap-1 text-xs text-ink-muted sm:flex">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              <span>Deliver across India</span>
            </div>
            <div className="flex items-center gap-3 md:hidden">
              <Link href="/seller" className="text-xs font-medium text-ink-muted hover:text-ink">
                Seller
              </Link>
              <Link href="/admin" className="text-xs font-medium text-ink-muted hover:text-ink">
                Admin
              </Link>
            </div>
          </div>

          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/search?q=${encodeURIComponent(searchTerm.trim())}`);
            }}
            className="relative flex-1 md:max-w-xl"
          >
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder='Search milk, atta, "doodh", brands...'
              aria-label="Search products"
              className="h-10 w-full rounded-[8px] border border-border bg-canvas pl-9 pr-4 text-sm text-ink placeholder:text-ink-muted"
            />
          </form>

          <nav className="hidden items-center gap-4 md:flex">
            <Link
              href="/seller"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
            >
              <Store className="h-4 w-4" strokeWidth={1.75} />
              Seller
            </Link>
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
            >
              <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
              Admin
            </Link>
          </nav>
        </div>

        <div className="mx-auto flex max-w-6xl gap-2 overflow-x-auto px-4 pb-2.5 md:px-6">
          <Link
            href="/search"
            className="shrink-0 rounded-[6px] bg-secondary px-3 py-1 text-xs font-medium text-primary"
          >
            All products
          </Link>
          {categories.data?.data.categories.map((cat) => (
            <Link
              key={cat.id}
              href={`/search?categoryId=${encodeURIComponent(cat.id)}`}
              className="shrink-0 rounded-[6px] border border-border bg-surface px-3 py-1 text-xs font-medium text-ink-muted hover:border-primary/40 hover:text-ink"
            >
              {cat.name}
            </Link>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-5 md:px-6">
        <section className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-secondary px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              Verified Indian sellers
            </p>
            <p className="mt-0.5 text-sm text-ink">
              Every listing is reviewed by an admin before it goes live.
            </p>
          </div>
          <Link
            href="/search"
            className="shrink-0 text-sm font-semibold text-primary hover:underline"
          >
            Browse all
          </Link>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h1 className="text-lg font-semibold text-ink">Latest products</h1>
            <Link href="/search" className="text-xs font-medium text-primary hover:underline">
              View all
            </Link>
          </div>

          {products.isLoading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="rounded-[10px] border border-border bg-surface p-3">
                  <Skeleton className="aspect-square w-full" />
                  <Skeleton className="mt-3 h-3 w-16" />
                  <Skeleton className="mt-2 h-4 w-full" />
                  <Skeleton className="mt-4 h-7 w-full" />
                </div>
              ))}
            </div>
          ) : products.isError ? (
            <ErrorState
              message={products.error instanceof Error ? products.error.message : "Could not reach API"}
              onRetry={() => void products.refetch()}
            />
          ) : products.data!.data.length === 0 ? (
            <EmptyState
              title="No live products yet."
              description="Once a verified seller submits a product and an admin approves it, it will appear here."
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {products.data!.data.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  qty={cartQty[p.id] ?? 0}
                  onAdd={() => setCartQty((prev) => ({ ...prev, [p.id]: 1 }))}
                  onChangeQty={(next) =>
                    setCartQty((prev) => {
                      const copy = { ...prev };
                      if (next <= 0) delete copy[p.id];
                      else copy[p.id] = next;
                      return copy;
                    })
                  }
                />
              ))}
            </div>
          )}
        </section>
      </main>

      {totalItems > 0 ? (
        <div className="fixed inset-x-4 bottom-4 z-30 mx-auto max-w-md md:inset-x-auto md:right-6">
          <div className="flex items-center justify-between rounded-[10px] bg-primary px-4 py-3 text-white shadow-lg">
            <span className="tabular-nums text-sm font-semibold">
              {totalItems} {totalItems === 1 ? "item" : "items"} in cart
            </span>
            <Link href="/search" className="text-xs font-semibold underline">
              Continue
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
