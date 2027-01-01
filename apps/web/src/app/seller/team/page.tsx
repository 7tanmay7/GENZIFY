"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { Button, Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";

interface MemberRow {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: string[];
}

export default function SellerTeamPage() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const query = useQuery({
    queryKey: ["seller-team"],
    queryFn: () => apiFetch<{ members: MemberRow[] }>("/api/v1/companies/me/team")
  });

  const invite = useMutation({
    mutationFn: () =>
      apiFetch("/api/v1/companies/me/team/invite", {
        method: "POST",
        body: JSON.stringify({ email, permissions: ["products:read", "orders:read"] })
      }),
    onSuccess: () => {
      setEmail("");
      void qc.invalidateQueries({ queryKey: ["seller-team"] });
    }
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Team</h1>
        <p className="mt-1 text-sm text-ink-muted">Invite staff members with scoped permissions.</p>
      </div>

      <Card className="p-5">
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate();
          }}
        >
          <input
            type="email"
            required
            placeholder="staff@company.in"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-10 flex-1 rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
          />
          <Button type="submit" disabled={invite.isPending}>
            Invite staff
          </Button>
        </form>
      </Card>

      {query.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : query.isError ? (
        <ErrorState
          message={query.error instanceof Error ? query.error.message : "Failed to load team"}
          onRetry={() => void query.refetch()}
        />
      ) : query.data!.data.members.length === 0 ? (
        <EmptyState title="No team members yet." description="Invited staff will appear here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-canvas/60 text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Permissions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {query.data!.data.members.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3 font-medium text-ink">{m.name}</td>
                  <td className="px-4 py-3 text-ink-muted">{m.email}</td>
                  <td className="px-4 py-3 capitalize text-ink">{m.role}</td>
                  <td className="px-4 py-3 text-xs text-ink-muted">
                    {m.role === "owner" ? "All permissions" : m.permissions.join(", ")}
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
