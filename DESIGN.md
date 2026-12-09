# North Barn Studio — Design System & Accessibility Standards (`DESIGN.md`)

This document defines the canonical visual tokens, layout ergonomics, visual-safety ceilings, and keyboard/accessibility requirements for **North Barn Studio**. All UI work across the Unified Hub, Music & Video Studio, Game Studio, 3D Sculpt / Character Forge, and App & Web Studio must conform to these standards.

---

## 1. Dual-Theme Color Tokens (Obsidian Studio & Sunlight Paper)

North Barn Studio uses a **Dual-Theme** palette audited side-by-side in **Obsidian Studio Dark** (default studio cockpit) and **Sunlight Paper** (`#F4F5F7`, high-legibility light surface), unified by the **Warm Lantern Amber** (`#F59E0B` / `#FFC174`) primary accent and crisp **Emerald** (`#10B981` / `#4EDEA3`) status dots.

| Token Role | Obsidian Studio Dark | Sunlight Paper | Repo Grounding |
| :--- | :--- | :--- | :--- |
| **Recessed Well / Lowest Container** (`--color-surface-lowest`) | `#0E0E10` | `#E5E7EB` | `src/index.css`, `UnifiedHubLanding.tsx`, `SqliteSyncInspectorDrawer.tsx` |
| **Base Canvas / Surface** (`--color-surface-canvas`) | `#131315` | `#F4F5F7` | `src/index.css`, `src/App.tsx`, `StudioPageShell.tsx` |
| **Elevated Card / Panel / Drawer** (`--color-surface-low`) | `#1C1B1D` | `#FFFFFF` | `src/index.css`, `UnifiedHubLanding.tsx`, `GameStudioWorkspace.tsx`, `AppWebStudioWorkspace.tsx` |
| **Floating Bar / Overlay Container** (`--color-surface-container`) | `#201F22` | `#F8FAFC` | `src/index.css`, `JarvisSideSnapDock.tsx`, `CloudGpuDrawer.tsx` |
| **Elevated Control / Pill** (`--color-surface-high`) | `#2A2A2C` | `#F1F5F9` | `src/index.css`, `NorthBarnTopBar.tsx` |
| **Progress Track / Subtle Well** (`--color-surface-highest`) | `#353437` | `#E2E8F0` | `src/index.css`, `CloudGpuDrawer.tsx` |
| **Surface Bright (Borders/Hover/Bright Ink Pills Only)** (`--color-surface-bright`) | `#39393B` | `#CBD5E1` | `src/index.css` — strictly reserved for hairline hover states & `#F4F4F5` ink pills; never place muted `#A1A1AA` copy on `#39393B` |
| **Primary Ink** (`--color-ink-primary` / `--color-ink-soft`) | `#F4F4F5` / `#E5E1E4` | `#111827` / `#1F2937` | `src/index.css`, `src/components/northbarn/AppWebStudioWorkspace.tsx` |
| **Muted Secondary Ink** (`--color-text-muted`) | `#A1A1AA` | `#475569` | `src/index.css`, `src/styles/contrastTokens.test.ts` |
| **Hairline Border / Hover / Divider** | `rgba(255,255,255,0.08)` / `0.16` / `0.06` | `rgba(15,23,42,0.10)` / `0.22` / `0.08` | `src/index.css` (`--border-hairline`, `--border-hairline-hover`, `--border-divider`) |
| **Primary Accent** (`--color-accent-container` / `--color-accent-primary`) | `#F59E0B` / `#FFC174` | `#F59E0B` / `#B45309` | Active stage, generation, and high-priority CTAs (`DEFAULT_APP_ACCENT_HEX`) |
| **On-Accent Ink** | `#09090B` | `#09090B` | Dark ink on solid `#F59E0B` buttons for high contrast |
| **Healthy / Synced Status Dot** (`--color-status-healthy` / `--color-status-emerald`) | `#4EDEA3` / `#10B981` | `#047857` / `#059669` | `6px` (`w-1.5 h-1.5`) status dots paired with subtle text instead of loud filled badges |

### Contrast Requirements
- Normal body and UI text must meet **WCAG 2.2 AA `>= 4.5:1`** contrast (`>= 3.0:1` for large text / bold UI icons / non-text controls).
- `src/styles/contrastTokens.test.ts` verifies WCAG 2.2 AA contrast for `--color-text-muted` (`#A1A1AA`), `--color-text-placeholder` (`#94A3B8`), `--color-icon-subtle`, `--color-border-control`, and `--color-slider-track` across all Obsidian Studio dark surfaces (`#0E0E10`, `#131315`, `#1C1B1D`) and Sunlight Paper light surfaces (`#F4F5F7`, `#FFFFFF`, `#F8FAFC`, `#F1F5F9`).
- Never place muted `#A1A1AA` text on `#39393B` (`--color-surface-bright`).
- `src/components/northbarn/AppWebStudioWorkspace.tsx` runs deterministic contrast checks for Obsidian Dark, Sunlight Paper (`#F4F5F7`), and the active accent on both themes.
- Avoid placing `#F59E0B` text directly on `#F4F5F7` light backgrounds for small body copy; pair amber accents with `#09090B` dark ink on filled controls or `#B45309` darker amber ink on light surfaces.

---

## 2. Typography & CSS Foundation

Styling is powered by **Tailwind CSS v4** (`@import "tailwindcss";` in `src/index.css`, configured via `@tailwindcss/vite` in `vite.config.ts`) with fonts loaded in `index.html`:

- `--font-display`: `'Bricolage Grotesque', system-ui, sans-serif` — applied to `h1`, `h2`, `h3`, and `.font-display` (`src/index.css`).
- `--font-sans`: `'DM Sans', system-ui, sans-serif` — default body and control typography (`src/index.css`).
- `--font-mono`: `'JetBrains Mono', ui-monospace, monospace` — applied via `.font-mono-tabular` with `font-variant-numeric: tabular-nums` for timecodes, BPM, VRAM telemetry, and benchmark metrics (`src/index.css`).

---

## 3. UI & Accessibility Standards

### 3.1 Tap Target Size (`>= 44×44px`)
- Every interactive control (buttons, icon buttons, tabs, toggles, close icons, form inputs) must provide a minimum hit area of **`>= 44×44px`** (e.g., `min-h-[44px] min-w-[44px]` or `h-11`).
- This standard is **explicitly stricter than WCAG 2.2 AA (`24×24px`, SC 2.5.8 Target Size Minimum)** to keep creative workflows calm, reliable on touch/pen displays, and low-friction during long sessions.

### 3.2 Breathing Room / Negative Space (`>= 40%`)
- Maintain at least **`>= 40%` breathing room (negative space)** across workspace layouts, drawers, cards, and modals.
- Prefer progressive disclosure, generous padding, and clear visual hierarchy over dense wall-to-wall toolbars so the primary creative canvas (3D viewport, cinema monitor, or preview frame) stays dominant.

### 3.3 Visual Safety Ceilings (Ruskin Luminance & Flash Rate)
- **Ruskin Luminance `<= 0.84`:** Keep scene lighting, beat-reactive bloom, and full-bleed UI surfaces at or below `0.84` relative luminance (`RUSKIN_MAX_LUMINANCE = 0.84` in `src/world/cinemaStageStudio.ts`, enforced by `visual_safety_clamp` in `src/agent/taskGuard.ts`). Never use harsh full-viewport `#FFFFFF` flashes.
- **Flash / Pulse Rate `<= 3.0 Hz`:** All pulsing indicators, beat-reactive VFX, and animated state transitions must remain at or below `3.0 Hz` (`MAX_SAFE_FLASH_HZ = 3.0` in `src/world/cinemaStageStudio.ts`, enforced by `src/agent/taskGuard.ts`).

### 3.4 Reduced Motion (`prefers-reduced-motion`)
- Always respect `@media (prefers-reduced-motion: reduce)` and Tailwind `motion-reduce:*` utilities (e.g., `motion-reduce:animate-none`, `motion-reduce:transition-none`).
- Non-essential pulses (`animate-pulse`), spring/slide transitions, and ambient motion effects must degrade cleanly to instant or static state updates when reduced motion is requested.

### 3.5 High-Contrast `focus-visible` Rings
- Every focusable element (`button`, `a`, `input`, `select`, `textarea`, custom slider, tab) must render a clear, high-contrast **`focus-visible`** outline or ring (for example, `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]` as used in `src/components/northbarn/StudioAuthGate.tsx`, or `focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400` as used in `src/components/StudioHubWorkspace.tsx`, and `.studio-slider:focus-visible` in `src/index.css`).
- **Never use bare `outline-none`** (or `focus:outline-none`) without an accompanying visible `focus-visible` ring/outline indicator.

### 3.6 Modal & Drawer Keyboard Accessibility (`useDialogA11y`)
- Every modal dialog and undocked overlay drawer (`role="dialog" aria-modal="true"`) must wire **`useDialogA11y`** (`src/hooks/useDialogA11y.ts`, verified by `src/hooks/useDialogA11y.test.ts`).
- `useDialogA11y` enforces four guarantees:
  1. Captures the previously focused trigger element on open and restores focus on close.
  2. Moves initial focus inside the dialog container on open.
  3. Traps `Tab` and `Shift+Tab` cycling strictly within the topmost open dialog.
  4. Dismisses the topmost dialog on `Escape` (when `canClose` is true).
- For dual-mode drawers that can be either docked or floating overlays (such as `src/components/AiXRayDrawer.tsx` and `src/components/CloudGpuDrawer.tsx`), pass `open: open && !docked` so focus trapping only engages in modal overlay mode.
- Existing modal/drawer consumers: `ExportModal.tsx`, `WorldExportModal.tsx`, `EngineExportModal.tsx`, `CharacterForgeModal.tsx`, `AgentManualModal.tsx`, `AiXRayDrawer.tsx`, and `CloudGpuDrawer.tsx`.
