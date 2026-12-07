# Trailer Load Planner

[Versión en español](README.es.md)

A local-first web app that helps a logistics coordinator turn customer demand (EDI files) into a weekly shipping plan, arrange pallets visually inside trailers, and generate the shipping paperwork for each day. It started as a tool for real day-to-day work in automotive logistics and grew into a full planning system.

> **Status:** personal project in active use. Customer templates and real shipping documents are **not** included (see [Not included](#not-included)).

## What it does

- **EDI import** – reads demand files (CSV/Excel) and keeps a per-day demand history. A new file updates demand from today onward and leaves past days untouched, showing a diff of what changed.
- **Weekly planner** – trucks per route and day, move demand between days by pieces (half truck, full truck, custom quantity), pull load forward with confirmation warnings, fill a truck with a chosen part, and see pending / surplus / extra load at a glance. Loose-load routes (no truck capacity) are handled separately.
- **Daily plan board** – drag-and-drop pallets across trailers with capacity bars, destination limits and LIFO unload ordering. It stays **in sync both ways** with the weekly planner, with one coherent undo/redo.
- **Fill rules** – per-part pallet and piece rules that drive capacity calculations.
- **Documentation** – fills packing lists, commercial invoices, bills of lading and labels from per-destination Excel/CSV templates, with consecutive numbering by prefix.
- **History and safety** – every manual action is logged; restore points (snapshots), manual backup/restore, storage-quota warnings and full persistence between sessions.

## Tech stack

React 18 · TypeScript (strict) · Vite · Zustand · Tailwind CSS · dnd-kit · ExcelJS / SheetJS / JSZip · Vitest + Testing Library

## Architecture

Four layers with the dependency rule **enforced by ESLint** (`no-restricted-imports`):

```
src/
  domain/          pure rules: pallets, occupancy, validation (no React, no storage)
  application/     use cases and ports (planner strategy, move/lock/replan, import/export)
  infrastructure/  storage, Excel/CSV/EDI adapters, document generation, weekly-plan engine
  presentation/    pages, components, Zustand stores, board <-> weekly sync
```

Notable decisions:
- The weekly plan is the source of truth; the daily board is its detailed view, linked through explicit sync hooks that avoid loops.
- Persistence uses versioned, defensive reads, debounced writes with flush on exit, and a rehydration flag so loading never overwrites data.
- Nothing moves on its own: every change comes from an explicit user action and is undoable.

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173 (fixed port: localStorage is per-origin)
npm run test       # unit and UI tests
npm run lint
npm run build
```

On Windows you can also double-click `iniciar_organizador.bat`.

## Not included

To keep this repo free of customer and company data, these are left out (see `.gitignore`):

- `templates/` – per-destination BOL, commercial invoice, packing list and label templates.
- `tests/fixtures/` – real example documents and the part-code list used by the document tests.

Thirteen test files that depend on them are skipped by default (395 tests run). With your own files in those folders, run them with `TLP_PRIVATE_FIXTURES=1 npm test`. The app itself works without them; the Documentation screen simply asks you to upload templates.

## Docs

Design notes and decisions are in `docs/superpowers/specs/`.
