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

interface QueueRow {
  id: string;
  title: string;
  brand: string;
  status: string;
  companyName: string;
  minPricePaise: number;
}

interface DiffResponse {
  product: { id: string; title: string; status: string };
  changes: Array<{ field: string; current: unknown; proposed: unknown }>;
}

export default function AdminProductsPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const queue = useQuery({
    queryKey: ["admin-products"],
    queryFn: () => apiFetch<QueueRow[]>("/api/v1/admin/products?status=pending_review")
  });

  const diff = useQuery({
    queryKey: ["admin-product-diff", selectedId],
    enabled: Boolean(selectedId),
    queryFn: () => apiFetch<DiffResponse>(`/api/v1/admin/products/${selectedId}/diff`)
  });

  const decide = useMutation({
    mutationFn: (vars: { id: string; decision: "approve" | "reject"; reason?: string }) =>
      apiFetch(`/api/v1/admin/products/${vars.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          decision: vars.decision,
          ...(vars.reason ? { reason: vars.reason } : {})
        })
      }),
    onSuccess: (_res, vars) => {
      setFeedback(`Listing ${vars.decision === "approve" ? "approved" : "rejected"}.`);
      setRejectReason("");
      setSelectedId(null);
      void qc.invalidateQueries({ queryKey: ["admin-products"] });
      void qc.invalidateQueries({ queryKey: ["admin-overview"] });
    }
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Product approvals</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Review pending submissions and live revision diffs before publishing.
        </p>
      </div>

      {feedback ? (
        <div role="status" className="rounded-[8px] border border-success/30 bg-secondary px-4 py-2.5 text-sm text-success">
          {feedback}
        </div>
      ) : null}

      {queue.isLoading ? (
        <Card className="space-y-3 p-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      ) : queue.isError ? (
        <ErrorState
          message={queue.error instanceof Error ? queue.error.message : "Unable to load queue"}
          onRetry={() => void queue.refetch()}
        />
      ) : queue.data!.data.length === 0 ? (
        <EmptyState
          title="No listings waiting for review."
          description="New seller submissions and live product edits will appear here."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Seller</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {queue.data!.data.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedId(row.id)}
                    className={`cursor-pointer transition-colors hover:bg-secondary/40 ${
                      selectedId === row.id ? "bg-secondary/60" : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-medium text-ink">{row.title}</td>
                    <td className="px-4 py-3 text-ink-muted">{row.companyName}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="tabular-nums px-4 py-3 text-right text-ink">
                      {formatInrFromPaise(row.minPricePaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="p-5">
            {!selectedId ? (
              <p className="text-sm text-ink-muted">Select a listing to inspect changes and decide.</p>
            ) : diff.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-ink">{diff.data?.data.product.title}</h2>
                  <p className="text-xs text-ink-muted">
                    {diff.data?.data.changes.length
                      ? "Pending revision changes"
                      : "Initial submission review"}
                  </p>
                </div>

                {diff.data?.data.changes.map((c) => (
                  <div key={c.field} className="rounded-[8px] border border-border p-3 text-xs">
                    <p className="font-semibold uppercase text-ink-muted">{c.field}</p>
                    <p className="mt-1 text-danger line-through">{String(c.current)}</p>
                    <p className="mt-0.5 text-success">{String(c.proposed)}</p>
                  </div>
                ))}

                <label className="block text-xs font-medium text-ink-muted">
                  Rejection reason (required to reject)
                  <textarea
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    rows={2}
                    placeholder="Explain what the seller needs to fix..."
                    className="mt-1 w-full rounded-[8px] border border-border bg-surface p-2 text-sm text-ink"
                  />
                </label>

                <div className="flex gap-2">
                  <Button
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: selectedId, decision: "approve" })}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="danger"
                    disabled={decide.isPending || rejectReason.trim().length < 5}
                    onClick={() =>
                      decide.mutate({
                        id: selectedId,
                        decision: "reject",
                        reason: rejectReason.trim()
                      })
                    }
                  >
                    Reject
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
