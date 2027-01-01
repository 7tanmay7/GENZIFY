import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Card({
  children,
  className = ""
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[10px] border border-border bg-surface shadow-[0_1px_2px_rgb(32_41_35/0.04)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  const variants = {
    primary: "bg-primary text-white hover:bg-primary-hover disabled:opacity-50",
    secondary:
      "border border-border bg-surface text-ink hover:bg-secondary disabled:opacity-50",
    danger: "bg-danger text-white hover:opacity-90 disabled:opacity-50",
    ghost: "text-ink-muted hover:bg-secondary hover:text-ink disabled:opacity-50"
  };

  return (
    <button
      {...props}
      className={`inline-flex h-10 items-center justify-center gap-2 rounded-[8px] px-4 text-sm font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    />
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    live: "bg-secondary text-success",
    approved: "bg-secondary text-success",
    active: "bg-secondary text-success",
    pending: "bg-[#FDF4E3] text-[#9A6510]",
    pending_review: "bg-[#FDF4E3] text-[#9A6510]",
    draft: "bg-[#EFF2F0] text-ink-muted",
    paused: "bg-[#EFF2F0] text-ink-muted",
    rejected: "bg-[#FBECEC] text-danger",
    suspended: "bg-[#FBECEC] text-danger",
    archived: "bg-[#EFF2F0] text-ink-muted"
  };

  const label = status.replaceAll("_", " ");
  return (
    <span
      className={`inline-flex items-center rounded-[6px] px-2 py-0.5 text-xs font-medium capitalize ${styles[status] ?? "bg-[#EFF2F0] text-ink-muted"}`}
    >
      {label}
    </span>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[6px] bg-[#E5EAE6]/80 ${className}`}
    />
  );
}

export function EmptyState({
  title,
  description,
  action
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-border bg-surface px-6 py-12 text-center">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-[10px] border border-danger/25 bg-[#FBECEC]/60 px-6 py-10 text-center"
    >
      <h3 className="text-sm font-semibold text-danger">Could not load data</h3>
      <p className="mt-1 text-sm text-ink-muted">{message}</p>
      {onRetry ? (
        <Button variant="secondary" className="mt-4 h-9" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
