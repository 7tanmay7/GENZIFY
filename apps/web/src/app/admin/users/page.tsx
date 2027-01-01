"use client";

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

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
  status: string;
}

export default function AdminUsersPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => apiFetch<UserRow[]>("/api/v1/admin/users")
  });

  const toggle = useMutation({
    mutationFn: (vars: { id: string; status: "active" | "suspended" }) =>
      apiFetch(`/api/v1/admin/users/${vars.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: vars.status })
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin-users"] })
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Users</h1>
        <p className="mt-1 text-sm text-ink-muted">Manage buyer, seller, and admin accounts.</p>
      </div>

      {query.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load users"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.length === 0 ? (
        <EmptyState title="No users found." description="Registered accounts will appear here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">{u.name}</p>
                    <p className="text-xs text-ink-muted">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 capitalize text-ink-muted">{u.role}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={u.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="secondary"
                      className="h-8 px-3 text-xs"
                      onClick={() =>
                        toggle.mutate({
                          id: u.id,
                          status: u.status === "active" ? "suspended" : "active"
                        })
                      }
                    >
                      {u.status === "active" ? "Suspend" : "Activate"}
                    </Button>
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
