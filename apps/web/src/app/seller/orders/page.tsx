"use client";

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

interface SellerOrderRow {
  id: string;
  orderId: string;
  totalPaise: number;
  status: string;
  trackingRef: string | null;
  createdAt: string;
}

export default function SellerOrdersPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["seller-orders"],
    queryFn: () => apiFetch<SellerOrderRow[]>("/api/v1/orders/seller")
  });

  const advance = useMutation({
    mutationFn: (vars: { id: string; status: string }) =>
      apiFetch(`/api/v1/orders/seller/${vars.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status })
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["seller-orders"] })
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Orders</h1>
        <p className="mt-1 text-sm text-ink-muted">Fulfill sub-orders assigned to your store.</p>
      </div>

      {query.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load orders"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.length === 0 ? (
        <EmptyState title="No orders yet." description="Confirmed buyer sub-orders will appear here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Sub-order</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Total</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.map((o) => {
                const next =
                  o.status === "confirmed"
                    ? "packed"
                    : o.status === "packed"
                      ? "shipped"
                      : o.status === "shipped"
                        ? "delivered"
                        : null;
                return (
                  <tr key={o.id}>
                    <td className="px-4 py-3 font-mono text-xs text-ink">{o.id.slice(0, 8)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right text-ink">
                      {formatInrFromPaise(o.totalPaise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {next ? (
                        <Button
                          variant="secondary"
                          className="h-8 px-3 text-xs capitalize"
                          onClick={() => advance.mutate({ id: o.id, status: next })}
                        >
                          Mark {next}
                        </Button>
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
