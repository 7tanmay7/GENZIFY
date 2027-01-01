"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge
} from "@/components/ui/primitives";

interface CompanyRow {
  id: string;
  legalName: string;
  brandName: string;
  regIdValue: string | null;
  pan: string | null;
  status: string;
}

export default function AdminCompaniesPage() {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const query = useQuery({
    queryKey: ["admin-companies"],
    queryFn: () => apiFetch<CompanyRow[]>("/api/v1/admin/companies")
  });

  const decide = useMutation({
    mutationFn: (vars: { id: string; decision: "approve" | "reject" | "suspend"; reason?: string }) =>
      apiFetch(`/api/v1/admin/companies/${vars.id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          decision: vars.decision,
          ...(vars.reason ? { reason: vars.reason } : {})
        })
      }),
    onSuccess: () => {
      setReason("");
      void qc.invalidateQueries({ queryKey: ["admin-companies"] });
      void qc.invalidateQueries({ queryKey: ["admin-overview"] });
    }
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Company verification</h1>
        <p className="mt-1 text-sm text-ink-muted">Approve, reject with reason, or suspend seller accounts.</p>
      </div>

      <input
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (required for reject/suspend, min 5 characters)"
        className="h-10 w-full max-w-md rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
      />

      {query.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load companies"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.length === 0 ? (
        <EmptyState title="No companies in queue." description="New seller applications will appear here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">Reg ID / PAN</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">{c.brandName}</p>
                    <p className="text-xs text-ink-muted">{c.legalName}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-muted">
                    {c.regIdValue ?? "—"} / {c.pan ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-2">
                      <Button
                        className="h-8 px-3 text-xs"
                        onClick={() => decide.mutate({ id: c.id, decision: "approve" })}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="danger"
                        className="h-8 px-3 text-xs"
                        disabled={reason.trim().length < 5}
                        onClick={() => decide.mutate({ id: c.id, decision: "reject", reason: reason.trim() })}
                      >
                        Reject
                      </Button>
                    </div>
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
