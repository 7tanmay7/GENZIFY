"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { Card, ErrorState, Skeleton } from "@/components/ui/primitives";

interface AdminOverview {
  pendingCompanies: number;
  pendingProducts: number;
  pendingRevisions: number;
  liveProducts: number;
  totalUsers: number;
  openTickets: number;
}

export default function AdminOverviewPage() {
  const query = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => apiFetch<AdminOverview>("/api/v1/admin/overview")
  });

  if (query.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-44" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-3 h-7 w-16" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : "2FA admin sign-in required."}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const d = query.data!.data;
  const items = [
    { label: "Pending companies", value: d.pendingCompanies },
    { label: "Pending products", value: d.pendingProducts },
    { label: "Pending revisions", value: d.pendingRevisions },
    { label: "Live products", value: d.liveProducts },
    { label: "Users", value: d.totalUsers },
    { label: "Open support tickets", value: d.openTickets }
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Operations overview</h1>
        <p className="mt-1 text-sm text-ink-muted">Queues requiring human review and platform status.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <Card key={item.label} className="p-5">
            <p className="text-xs font-medium text-ink-muted">{item.label}</p>
            <p className="tabular-nums mt-2 text-2xl font-semibold text-ink">{item.value}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
