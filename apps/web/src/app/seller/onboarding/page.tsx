"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { Button, Card, ErrorState, Skeleton, StatusBadge } from "@/components/ui/primitives";

interface MyCompanyResponse {
  company: {
    id: string;
    legalName: string;
    brandName: string;
    status: string;
    rejectReason: string | null;
    onboardingStep: number;
    regIdType: string | null;
    regIdValue: string | null;
    pan: string | null;
    bankAccountMasked: string | null;
    bankIfsc: string | null;
  };
}

export default function SellerOnboardingPage() {
  const qc = useQueryClient();
  const [legalName, setLegalName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [pincode, setPincode] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const myCompany = useQuery({
    queryKey: ["my-company"],
    retry: false,
    queryFn: () => apiFetch<MyCompanyResponse>("/api/v1/companies/me")
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/v1/companies", {
        method: "POST",
        body: JSON.stringify({
          legalName,
          brandName,
          businessType: "private_limited",
          address: { line1, city, state: stateName, pincode }
        })
      }),
    onSuccess: () => {
      setFeedback("Company profile saved. Continue with registration ID and bank details.");
      void qc.invalidateQueries({ queryKey: ["my-company"] });
    }
  });

  if (myCompany.isLoading) {
    return <Skeleton className="h-64 w-full max-w-2xl" />;
  }

  const company = myCompany.data?.data.company;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Company onboarding</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Progress saves after each step so you can resume anytime.
        </p>
      </div>

      {feedback ? (
        <div role="status" className="rounded-[8px] border border-success/30 bg-secondary px-4 py-2.5 text-sm text-success">
          {feedback}
        </div>
      ) : null}

      {company ? (
        <Card className="space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-ink">{company.brandName}</h2>
              <p className="text-xs text-ink-muted">{company.legalName}</p>
            </div>
            <StatusBadge status={company.status} />
          </div>
          {company.rejectReason ? (
            <div className="rounded-[8px] border border-danger/30 bg-[#FBECEC] px-3 py-2 text-xs text-danger">
              Rejection reason: {company.rejectReason}
            </div>
          ) : null}
          <dl className="grid gap-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-ink-muted">Onboarding step</dt>
              <dd className="font-medium text-ink">Step {company.onboardingStep} of 5</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-muted">Registration ID</dt>
              <dd className="font-medium text-ink">{company.regIdValue ?? "Not added yet"}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-muted">PAN</dt>
              <dd className="font-medium text-ink">{company.pan ?? "Not added yet"}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-muted">Bank account</dt>
              <dd className="font-medium text-ink">
                {company.bankAccountMasked ? `${company.bankAccountMasked} (${company.bankIfsc})` : "Not added yet"}
              </dd>
            </div>
          </dl>
        </Card>
      ) : myCompany.isError &&
        !(myCompany.error instanceof Error && myCompany.error.message.includes("not belong")) ? (
        <ErrorState
          message={myCompany.error instanceof Error ? myCompany.error.message : "Sign in to start onboarding."}
          onRetry={() => void myCompany.refetch()}
        />
      ) : (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-ink">Step 2: Company details</h2>
          <form
            className="mt-4 grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <label className="text-xs font-medium text-ink-muted">
              Legal name
              <input
                required
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="text-xs font-medium text-ink-muted">
              Brand name
              <input
                required
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="text-xs font-medium text-ink-muted sm:col-span-2">
              Address line 1
              <input
                required
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="text-xs font-medium text-ink-muted">
              City
              <input
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="text-xs font-medium text-ink-muted">
              State
              <input
                required
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="text-xs font-medium text-ink-muted">
              Pincode
              <input
                required
                pattern="[1-9][0-9]{5}"
                value={pincode}
                onChange={(e) => setPincode(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Saving..." : "Save & continue"}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
