"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search, SlidersHorizontal } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { ProductCard, type CatalogProductCard } from "@/components/buyer/product-card";
import { Button, EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";

function SearchPageInner() {
  const router = useRouter();
  const params = useSearchParams();

  const qParam = params.get("q") ?? "";
  const categoryId = params.get("categoryId") ?? "";
  const sort = params.get("sort") ?? "relevance";
  const inStock = params.get("inStock") === "true";

  const [draftQ, setDraftQ] = useState(qParam);
  const [debouncedQ, setDebouncedQ] = useState(qParam);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(draftQ.trim()), 250);
    return () => clearTimeout(t);
  }, [draftQ]);

  const queryString = new URLSearchParams({
    ...(qParam ? { q: qParam } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(sort ? { sort } : {}),
    ...(inStock ? { inStock: "true" } : {})
  }).toString();

  const results = useQuery({
    queryKey: ["search", queryString],
    queryFn: () => apiFetch<CatalogProductCard[]>(`/api/v1/search?${queryString}`)
  });

  const autocomplete = useQuery({
    queryKey: ["autocomplete", debouncedQ],
    enabled: debouncedQ.length >= 2 && debouncedQ !== qParam,
    queryFn: () =>
      apiFetch<{ suggestions: Array<{ id: string; slug: string; title: string }> }>(
        `/api/v1/search/autocomplete?q=${encodeURIComponent(debouncedQ)}`
      )
  });

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`/search?${next.toString()}`);
  }

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 md:px-6">
          <Link href="/" className="shrink-0 text-base font-bold text-primary">
            Genzify
          </Link>
          <form
            className="relative flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              updateParam("q", draftQ.trim());
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              placeholder="Search products or Hinglish words (doodh, atta)..."
              className="h-10 w-full rounded-[8px] border border-border bg-canvas pl-9 pr-3 text-sm text-ink"
            />
            {autocomplete.data?.data.suggestions.length ? (
              <div className="absolute left-0 right-0 top-11 z-30 rounded-[8px] border border-border bg-surface shadow-md">
                {autocomplete.data.data.suggestions.map((s) => (
                  <Link
                    key={s.id}
                    href={`/p/${s.slug}`}
                    className="block px-3 py-2 text-sm text-ink hover:bg-secondary"
                  >
                    {s.title}
                  </Link>
                ))}
              </div>
            ) : null}
          </form>
        </div>

        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 pb-3 md:px-6">
          <SlidersHorizontal className="h-3.5 w-3.5 text-ink-muted" />
          <select
            aria-label="Sort results"
            value={sort}
            onChange={(e) => updateParam("sort", e.target.value)}
            className="h-8 rounded-[6px] border border-border bg-surface px-2.5 text-xs text-ink"
          >
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
            <option value="rating_desc">Top rated</option>
            <option value="newest">Newest</option>
          </select>
          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-border bg-surface px-2.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={inStock}
              onChange={(e) => updateParam("inStock", e.target.checked ? "true" : "")}
            />
            In stock only
          </label>
          {qParam || categoryId || inStock ? (
            <Button
              variant="ghost"
              className="h-8 px-2 text-xs"
              onClick={() => router.replace("/search")}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5 md:px-6">
        {results.isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-64 w-full" />
            ))}
          </div>
        ) : results.isError ? (
          <ErrorState
            message={results.error instanceof Error ? results.error.message : "Search unavailable"}
            onRetry={() => void results.refetch()}
          />
        ) : results.data!.data.length === 0 ? (
          <EmptyState
            title="No matching products."
            description="Try a shorter keyword or clear active filters."
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {results.data!.data.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">Loading search...</div>}>
      <SearchPageInner />
    </Suspense>
  );
}
