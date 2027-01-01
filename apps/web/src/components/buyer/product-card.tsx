"use client";

import Link from "next/link";
import { Plus, Minus } from "lucide-react";
import { formatInrFromPaise } from "@/lib/api-client";

export interface CatalogProductCard {
  id: string;
  slug: string;
  title: string;
  brand: string;
  minPricePaise: number;
  mrpPaise?: number;
  hasInStock: boolean;
  ratingAvg?: string;
}

export function ProductCard({
  product,
  qty = 0,
  onAdd,
  onChangeQty
}: {
  product: CatalogProductCard;
  qty?: number;
  onAdd?: () => void;
  onChangeQty?: (nextQty: number) => void;
}) {
  const discount =
    product.mrpPaise && product.mrpPaise > product.minPricePaise
      ? Math.round(((product.mrpPaise - product.minPricePaise) / product.mrpPaise) * 100)
      : 0;

  return (
    <article className="flex flex-col rounded-[10px] border border-border bg-surface p-3 transition-colors hover:border-primary/35">
      <Link href={`/p/${product.slug}`} className="block">
        <div className="relative flex aspect-square w-full items-center justify-center rounded-[8px] bg-canvas text-xs text-ink-muted">
          <span className="font-medium uppercase tracking-wide">{product.brand.slice(0, 12)}</span>
          {discount > 0 ? (
            <span className="absolute left-2 top-2 rounded-[4px] bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-white">
              {discount}% OFF
            </span>
          ) : null}
        </div>
        <p className="mt-2 text-[11px] font-medium text-ink-muted">{product.brand}</p>
        <h3 className="mt-0.5 line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-5 text-ink">
          {product.title}
        </h3>
      </Link>

      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        <div>
          <p className="tabular-nums text-sm font-semibold text-ink">
            {formatInrFromPaise(product.minPricePaise)}
          </p>
          {product.mrpPaise && product.mrpPaise > product.minPricePaise ? (
            <p className="tabular-nums text-[11px] text-ink-muted line-through">
              {formatInrFromPaise(product.mrpPaise)}
            </p>
          ) : null}
        </div>

        {!product.hasInStock ? (
          <span className="text-[11px] font-medium text-danger">Out of stock</span>
        ) : qty > 0 && onChangeQty ? (
          <div
            className="inline-flex h-8 items-center rounded-[6px] bg-primary text-white"
            aria-label={`Quantity for ${product.title}`}
          >
            <button
              type="button"
              aria-label="Decrease quantity"
              onClick={() => onChangeQty(qty - 1)}
              className="flex h-8 w-7 items-center justify-center hover:bg-primary-hover rounded-l-[6px]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="tabular-nums min-w-[20px] text-center text-xs font-semibold">{qty}</span>
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() => onChangeQty(qty + 1)}
              className="flex h-8 w-7 items-center justify-center hover:bg-primary-hover rounded-r-[6px]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex h-8 items-center justify-center rounded-[6px] border border-primary bg-secondary px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary hover:text-white cursor-pointer"
          >
            Add
          </button>
        )}
      </div>
    </article>
  );
}
