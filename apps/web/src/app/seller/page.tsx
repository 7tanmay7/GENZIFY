"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Package, ShoppingCart, IndianRupee } from "lucide-react";
import { apiFetch, formatInrFromPaise } from "@/lib/api-client";
import { Button, Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";

interface SellerDashboardData {
  totalProducts: number;
  productsByStatus: Record<string, number>;
  lowStockCount: number;
  lowStockItems: Array<{
    variantId: string;
    productTitle: string;
    sku: string;
    availableQty: number;
  }>;
  totalOrders: number;
  revenuePaise: number;
}

export default function SellerOverviewPage() {
  const query = useQuery({
    queryKey: ["seller-dashboard"],
    queryFn: () => apiFetch<SellerDashboardData>("/api/v1/companies/me/dashboard")
  });

  if (query.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-7 w-20" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : "Sign in as a seller to view your dashboard."}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const d = query.data!.data;
  const metrics = [
    { label: "Revenue", value: formatInrFromPaise(d.revenuePaise), icon: IndianRupee },
    { label: "Orders", value: String(d.totalOrders), icon: ShoppingCart },
    { label: "Products listed", value: String(d.totalProducts), icon: Package },
    { label: "Low stock alerts", value: String(d.lowStockCount), icon: AlertTriangle }
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Overview</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Store performance, product approvals, and inventory alerts.
          </p>
        </div>
        <Link href="/seller/products">
          <Button>Manage products</Button>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((m) => {
          const Icon = m.icon;
          return (
            <Card key={m.label} className="p-5">
              <div className="flex items-center justify-between text-ink-muted">
                <span className="text-xs font-medium">{m.label}</span>
                <Icon className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <p className="tabular-nums mt-2 text-2xl font-semibold text-ink">{m.value}</p>
            </Card>
          );
        })}
      </div>

      {d.totalProducts === 0 ? (
        <EmptyState
          title="Add your first product."
          description="List products with variants, GST rate, and images to submit for approval."
          action={
            <Link href="/seller/products">
              <Button>Add product</Button>
            </Link>
          }
        />
      ) : (
        <Card className="p-5">
          <h2 className="text-base font-semibold text-ink">Low-stock variants</h2>
          {d.lowStockItems.length === 0 ? (
            <p className="mt-2 text-sm text-ink-muted">All variants are above the low-stock threshold.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Product</th>
                    <th className="py-2 pr-4 font-medium">SKU</th>
                    <th className="py-2 font-medium text-right">Available</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.lowStockItems.map((item) => (
                    <tr key={item.variantId}>
                      <td className="py-2.5 pr-4 text-ink">{item.productTitle}</td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-ink-muted">{item.sku}</td>
                      <td className="tabular-nums py-2.5 text-right font-medium text-danger">
                        {item.availableQty}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
