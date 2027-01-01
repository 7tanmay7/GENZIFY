"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { apiFetch, formatInrFromPaise } from "@/lib/api-client";
import { Button, Card, ErrorState, Skeleton } from "@/components/ui/primitives";

interface ProductDetailResponse {
  product: {
    id: string;
    title: string;
    brand: string;
    description: string;
    taxRateBps: number;
    ratingAvg: string;
    ratingCount: number;
  };
  variants: Array<{
    id: string;
    sku: string;
    size: string | null;
    color: string | null;
    mrpPaise: number;
    sellingPricePaise: number;
    availableQty: number;
  }>;
}

export default function ProductDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [selectedIdx, setSelectedIdx] = useState(0);

  const query = useQuery({
    queryKey: ["product-detail", slug],
    queryFn: () => apiFetch<ProductDetailResponse>(`/api/v1/products/${slug}`)
  });

  if (query.isLoading) {
    return (
      <main className="mx-auto max-w-5xl p-4 md:p-8">
        <Skeleton className="h-6 w-28" />
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </main>
    );
  }

  if (query.isError) {
    return (
      <main className="mx-auto max-w-5xl p-4 md:p-8">
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Product not found"}
          onRetry={() => void query.refetch()}
        />
      </main>
    );
  }

  const { product, variants } = query.data!.data;
  const variant = variants[selectedIdx] ?? variants[0];
  const discount =
    variant && variant.mrpPaise > variant.sellingPricePaise
      ? Math.round(((variant.mrpPaise - variant.sellingPricePaise) / variant.mrpPaise) * 100)
      : 0;

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 md:px-6 md:py-10">
      <Link
        href="/search"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to products
      </Link>

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <Card className="flex aspect-square items-center justify-center bg-surface text-sm text-ink-muted">
          <span className="font-medium uppercase tracking-wide">{product.brand}</span>
        </Card>

        <div className="space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-primary">
              {product.brand}
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-ink">{product.title}</h1>
            <p className="mt-1 inline-flex items-center gap-1 text-xs text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-success" />
              Verified seller · Inclusive of {(product.taxRateBps / 100).toFixed(0)}% GST
            </p>
          </div>

          {variant ? (
            <div className="rounded-[10px] border border-border bg-surface p-4">
              <div className="flex items-baseline gap-2">
                <span className="tabular-nums text-2xl font-bold text-ink">
                  {formatInrFromPaise(variant.sellingPricePaise)}
                </span>
                {variant.mrpPaise > variant.sellingPricePaise ? (
                  <span className="tabular-nums text-sm text-ink-muted line-through">
                    {formatInrFromPaise(variant.mrpPaise)}
                  </span>
                ) : null}
                {discount > 0 ? (
                  <span className="text-xs font-semibold text-success">{discount}% off</span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                {variant.availableQty > 0
                  ? `In stock (${variant.availableQty} available)`
                  : "Currently out of stock"}
              </p>

              {variants.length > 1 ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {variants.map((v, idx) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className={`rounded-[6px] border px-3 py-1.5 text-xs font-medium ${
                        idx === selectedIdx
                          ? "border-primary bg-secondary text-primary"
                          : "border-border text-ink-muted hover:text-ink"
                      }`}
                    >
                      {v.size ?? v.color ?? v.sku}
                    </button>
                  ))}
                </div>
              ) : null}

              <Button className="mt-4 w-full" disabled={variant.availableQty <= 0}>
                {variant.availableQty > 0 ? "Add to cart" : "Out of stock"}
              </Button>
            </div>
          ) : null}

          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink">Description</h2>
            <p className="mt-1.5 text-sm leading-6 text-ink-muted">{product.description}</p>
          </Card>
        </div>
      </div>
    </main>
  );
}
