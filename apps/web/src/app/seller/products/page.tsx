"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, formatInrFromPaise } from "@/lib/api-client";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from "@/components/ui/primitives";

interface ProductRow {
  id: string;
  title: string;
  brand: string;
  status: string;
  minPricePaise: number;
  hasInStock: boolean;
  updatedAt: string;
}

export default function SellerProductsPage() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("");

  const query = useQuery({
    queryKey: ["seller-products", statusFilter],
    queryFn: () =>
      apiFetch<ProductRow[]>(
        `/api/v1/products/seller${statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ""}`
      )
  });

  const submitMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/products/seller/${id}/submit`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["seller-products"] })
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Products</h1>
          <p className="mt-1 text-sm text-ink-muted">Draft, submitted, live, and paused listings.</p>
        </div>
        <select
          aria-label="Filter products by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
        >
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_review">Pending review</option>
          <option value="live">Live</option>
          <option value="rejected">Rejected</option>
          <option value="paused">Paused</option>
        </select>
      </div>

      {query.isLoading ? (
        <Card className="space-y-3 p-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load products"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.length === 0 ? (
        <EmptyState
          title="Add your first product."
          description="Products appear here once created as drafts or submitted for review."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Brand</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Price</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-medium text-ink">{p.title}</td>
                  <td className="px-4 py-3 text-ink-muted">{p.brand}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="tabular-nums px-4 py-3 text-right text-ink">
                    {formatInrFromPaise(p.minPricePaise)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {p.status === "draft" || p.status === "rejected" ? (
                      <Button
                        variant="secondary"
                        className="h-8 px-3 text-xs"
                        disabled={submitMutation.isPending}
                        onClick={() => submitMutation.mutate(p.id)}
                      >
                        Submit
                      </Button>
                    ) : (
                      <span className="text-xs text-ink-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
