"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";

interface AuditRow {
  id: string;
  actorRole: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export default function AdminAuditPage() {
  const query = useQuery({
    queryKey: ["admin-audit"],
    queryFn: () => apiFetch<AuditRow[]>("/api/v1/admin/audit-logs")
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Audit logs</h1>
        <p className="mt-1 text-sm text-ink-muted">Immutable trail of admin and security actions.</p>
      </div>

      {query.isLoading ? (
        <Card className="space-y-3 p-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load audit logs"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.length === 0 ? (
        <EmptyState title="No audit events yet." description="Administrative actions will be recorded here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Actor role</th>
                <th className="px-4 py-3 font-medium">Entity</th>
                <th className="px-4 py-3 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3 font-mono text-xs text-ink">{row.action}</td>
                  <td className="px-4 py-3 capitalize text-ink-muted">{row.actorRole}</td>
                  <td className="px-4 py-3 capitalize text-ink-muted">{row.entityType}</td>
                  <td className="tabular-nums px-4 py-3 text-right text-xs text-ink-muted">
                    {new Date(row.createdAt).toLocaleString("en-IN")}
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
