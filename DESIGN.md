---
name: QuantumGuard Academic Design System (Oura-derived via DESIGN.md)
source: https://github.com/VoltAgent/awesome-design-md/tree/main/design-md/oura
description: >
  Warm-paper editorial academic & high-integrity proctoring design system adapted from
  Oura's DESIGN.md specification. Pairs Newsreader editorial serif headings with Inter
  grotesque UI prose and JetBrains Mono for code/keycaps, wrapped in warm linen paper
  (#F7F1E8), crisp white surfaces (#FFFFFF), stone hairlines (#E1DCD3), Deep Forest
  (#224228) for mastery & live integrity, Action Cobalt (#2A72DE) for decisive interactive
  CTAs, Antique Ochre (#AF751B) for review/warning states, and Clay/Alert Red (#6B443D /
  #D64531) for critical violations.
---

# QuantumGuard Design System (`DESIGN.md`)

## 1. Visual Theme & Atmosphere
Inspired by **Oura** in `VoltAgent/awesome-design-md` (`design-md/oura/DESIGN.md`), adapted for university learning and AI exam proctoring:
- Calm, sunlit **warm linen paper** (`#F7F1E8`) reduces eye strain during long study sessions and exams.
- Elevated **crisp white paper cards** (`#FFFFFF`) framed by warm `1px solid #E1DCD3` hairlines — no generic purple SaaS shadows or glowing neon accents.
- **Deep Forest (`#224228`)** signals authority, active navigation, verified students, and live status.
- **Action Cobalt (`#2A72DE`)** is reserved for decisive primary actions and focus indicators.
- **Antique Ochre (`#AF751B`)** highlights warnings, pending approvals, and secondary chart series.
- **Warm Obsidian (`data-theme="dim"`)** shifts smoothly to deep espresso-charcoal (`#141311`) with sage/cobalt/gold accents.

## 2. Core Color Tokens (Light / Warm Linen)
| Role | Hex | Token |
| --- | --- | --- |
| Warm Linen Canvas | `#F7F1E8` | `--qg-outer`, `--qg-canvas` |
| Soft Parchment Alt | `#EFE8DC` | `--qg-canvas-alt`, `--qg-surface-muted` |
| Inner Sidebar Paper | `#FBF8F3` | `--qg-sidebar` |
| Card Surface | `#FFFFFF` | `--qg-surface` |
| Stone Hairline | `#E1DCD3` | `--qg-line` |
| Hairline Strong | `#CCC6BA` | `--qg-line-strong` |
| Espresso Ink | `#1C1B1A` | `--qg-ink` |
| Stone Body | `#4A4741` | `--qg-secondary` |
| Muted Ash | `#68645D` | `--qg-muted` (≥ 5.2:1 contrast on `#FFFFFF`) |
| Forest (Brand / Verified / Live) | `#224228` | `--qg-forest` |
| Sage (Soft Forest / Progress) | `#5C6F5D` / `#CED4B8` | `--qg-sage` / `--qg-sage-pale` |
| Action Cobalt (Primary CTA / Links) | `#2A72DE` | `--qg-cobalt` |
| Antique Ochre (Warnings / Highlights) | `#AF751B` / `#DDAA61` | `--qg-ochre` |
| Clay / Alert Red (Violations / Errors) | `#6B443D` / `#D64531` | `--qg-clay` / `--qg-alert` |

## 3. Typography
- **Display & Headings:** `Newsreader` (optical serif, weights 400–600, tight editorial tracking).
- **UI Body, Tables & Controls:** `Inter` (weights 400–600, `tabular-nums` for every metric, score, timer, and pagination index).
- **Code / Keycaps / Coordinates:** `JetBrains Mono`.

## 4. Layout, Geometry & Interaction Rules
- **Radii:** Shell `18px`, cards `14px`, inner tiles `10px`, inputs `10px`, pill buttons & pagination chips `9999px` / `8px`.
- **Lists & Pagination:** Every student & faculty list/table uses the shared `<Pagination />` control (numbered page index, ellipsis for long sets, Previous/Next buttons, rows-per-page selector, and `Showing X–Y of Z` summary), resetting to page `1` whenever search/filters change.
- **Loading States:** Use layout-matched `<PageSkeleton />`, `<CardGridSkeleton />`, and `<TableSkeleton />` shimmer loaders while data fetches — never abrupt empty flashes.
- **Zero Mock Data:** Real backend API data only, with calm editorial `<EmptyState />` views when empty.
- **Motion:** Explicit `transition-colors` / `transition-transform` only, respecting `prefers-reduced-motion`.
