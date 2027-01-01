# Genzify Design System & UI/UX Spec

Derived from the approved Genzify Master UI/UX Design Brief. Used as the single source of truth for Phases 4–6 (`apps/web`).

## Brand Direction
- Functional inspiration: Blinkit/Instamart (buyer speed), Shopify (seller OS), Linear (admin ops), Stripe (checkout clarity).
- No purple gradients, no excessive glassmorphism, no emoji icons, no fake stats/testimonials, no oversized empty hero sections.
- Icons: Lucide line icons, consistent stroke width (`1.75` default, `1.5` for large empty states).
- Typeface: `Inter` via `next/font/google`.

## Color Tokens
| Token | Hex | Usage |
|---|---|---|
| `--color-primary` | `#176B45` | Primary actions, active states, key brand highlights |
| `--color-primary-hover` | `#125637` | Hover/pressed state for primary buttons |
| `--color-secondary` | `#EAF4ED` | Soft green surfaces, active sidebar pill, subtle badges |
| `--color-bg` | `#F7F8F6` | Page canvas |
| `--color-surface` | `#FFFFFF` | Cards, tables, drawers, dialogs, inputs |
| `--color-text` | `#202923` | Primary text |
| `--color-text-muted` | `#69756D` | Secondary text, labels, metadata |
| `--color-border` | `#E5EAE6` | Subtle card/table/input borders |
| `--color-accent` | `#E8A33B` | Ratings, pending/warning states, offer highlights |
| `--color-error` | `#D94848` | Validation errors, rejected/destructive states |
| `--color-success` | `#258451` | Approved, in-stock, delivered confirmations |

## Typography Scale (Inter)
- Display heading: `32–40px` / line-height `1.15` / weight `700` / tracking `-0.02em`
- Page heading: `24–28px` / line-height `1.2` / weight `600` / tracking `-0.015em`
- Section heading: `18–20px` / line-height `1.3` / weight `600`
- Body: `14–16px` / line-height `1.5` / weight `400`
- Label & metadata: `12–13px` / line-height `1.4` / weight `500`
- Prices: `tabular-nums` always.

## Spacing (4px base unit)
- Component inner spacing: `8–16px` (`2–4` units)
- Section spacing: `24–32px` (`6–8` units)
- Page padding desktop: `24–32px`
- Page padding mobile: `16px`
- Border radius: `8px` (inputs, buttons, badges), `10px` (table containers, small cards), `12–14px` (dialogs, drawers, major cards).
- Shadows: minimal (`0 1px 2px rgb(32 41 35 / 0.05)`) paired with `1px solid #E5EAE6`.
- Focus state: `2px solid #176B45` outline with `2px` offset (`focus-visible`).

## Breakpoints
- Mobile: `320px–767px` (buyer one-handed layout, floating cart bar)
- Tablet: `768px–1023px`
- Desktop: `1024px+` (persistent sidebar for Seller & Admin)

## Three Application Shells
1. **Buyer Marketplace** (`/`): Sticky search + location, category strip, compact offer banner, trending/recommended/popular sellers/recently viewed rails, dense responsive product grid, one-tap Add -> quantity stepper, floating cart bar on mobile.
2. **Seller Dashboard** (`/seller`): Overview, Products (All, Add, Drafts, Pending, Rejected), Inventory (Stock, Low Stock), Orders (All, Processing, Shipped, Completed), Analytics, Team, Company Profile, Settings. Onboarding wizard (Account -> Email -> Company -> Docs -> Bank -> Review) with auto-save/resume.
3. **Admin Dashboard** (`/admin`): Overview, Companies, Company Verification (doc preview + approve/reject/suspend), Product Approvals (side-by-side revision diff + mandatory reject reason), Products, Users, Categories, Orders, Support Tickets, Audit Logs, Settings.

## Required States per Major Screen
1. Initial loading
2. Skeleton loading
3. Empty (e.g. "Add your first product.", "No orders yet.", "Your cart is waiting.")
4. Error with retry action
5. Success feedback (toast / confirmation)
6. Disabled
7. Inline validation
