/**
 * WeeklyBoardSync — sincronía pura entre el tablero de Plan del día (LoadPlan: trailer por
 * trailer, tarima por tarima) y el planeador semanal (WeeklyPlan: camiones por día).
 *
 * El plan semanal es la fuente de verdad de qué va en cada camión de cada día; el tablero es
 * la vista detallada del mismo día. Cada trailer del tablero guarda `weeklyTruckId`.
 *
 * - boardFromWeekly (planeador → tablero): un trailer por camión del día, en el orden del plan.
 *   Por trailer y por parte + destino: si las piezas no cambiaron se conservan las tarimas tal
 *   como Jarek las acomodó; si cambiaron, ese grupo se vuelve a armar (tarimas fijadas). "Sin
 *   asignar" = pendiente del día en el planeador (mismo criterio: lo que no cambió se queda).
 * - weeklyFromBoard (tablero → planeador): lo que cambió en el tablero pasa a los camiones del día
 *   (una línea fijada por parte + destino; lo que no cambió conserva su línea). Si una parte queda
 *   con más piezas que la demanda del día y hay pendiente en días siguientes (y el destino se
 *   puede adelantar), se crean los moves de adelanto; lo que no tenga de dónde queda como sobra.
 * - boardRouteConflicts: un trailer ligado no puede mezclar rutas (como ROUTE_MISMATCH).
 * - Carga suelta (Springhill / Factory Zero): el trailer de ese camión lleva `looseLoad` (sin
 *   sobrecupo; se muestra "N pallets enviados") y placeOnBoard le mete todo lo de su ruta.
 */

import type { Destination, LoadPlan, Pallet, PartNumber, Trailer, TrailerType } from '@domain/entities';
import { OccupancyCalculator, PalletCalculator } from '@domain/index';
import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import { canAdvanceTo, isLooseLoad, rulePiecesPerPallet } from '../edi/GmShippingRules';
import type { Ymd } from './WeekCalendar';
import { removeTrucks, takeDemand } from './WeeklyPlanFill';
import {
  effectiveDemand,
  normPart,
  palletsFor,
  palletsPerTruckFor,
  partDestKey,
  pendingPartsFor,
  type DemandItem,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from './WeeklyPlanModel';

const EPS = 1e-6;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

export interface BoardSyncCatalog {
  parts: PartNumber[];
  destinations: Destination[];
  trailerTypes: TrailerType[];
}

const slugId = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Destino del catálogo para un código GM (mismo id que crea addDestination(gmCode)). */
export function findDestinationForGm(destinations: Destination[], gmCode: string): Destination | undefined {
  return (
    destinations.find((d) => d.id === gmCode) ??
    destinations.find((d) => d.id === slugId(gmCode)) ??
    destinations.find((d) => d.name.trim().toUpperCase() === gmCode.trim().toUpperCase())
  );
}

/** Id de destino del tablero para un destino GM (si no está en el catálogo, el propio código). */
export const boardDestIdForGm = (destinations: Destination[], gm: string): string =>
  findDestinationForGm(destinations, gm)?.id ?? gm;

/** Destino GM de un destino del tablero (por su nombre en el catálogo, o por el id). */
export function gmForBoardDest(destinations: Destination[], destinationId: string): string {
  const name = destinations.find((d) => d.id === destinationId)?.name ?? destinationId;
  return resolveGmDestination(name).gmCode;
}

const routeOfGm = (gm: string): string => resolveGmDestination(gm).truckGroupKey;

interface Group {
  partCode: string;
  gm: string;
  pieces: number;
}

/** Piezas por parte + destino GM de unas tarimas. */
function groupPallets(pallets: Pallet[], destinations: Destination[]): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const p of pallets) {
    const gm = gmForBoardDest(destinations, p.destinationId);
    const key = partDestKey(p.partCode, gm);
    const g = out.get(key);
    if (g) g.pieces += p.pieces;
    else out.set(key, { partCode: normPart(p.partCode), gm, pieces: p.pieces });
  }
  return out;
}

function groupLines(lines: WeeklyLine[]): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const l of lines) {
    if (!(l.pieces > 0)) continue;
    const key = partDestKey(l.partCode, l.gmDestination);
    const g = out.get(key);
    if (g) g.pieces += l.pieces;
    else out.set(key, { partCode: normPart(l.partCode), gm: l.gmDestination, pieces: l.pieces });
  }
  return out;
}

const palletKey = (p: Pallet, destinations: Destination[]) => partDestKey(p.partCode, gmForBoardDest(destinations, p.destinationId));

/** Tarimas nuevas para un grupo: piezas por tarima de la regla GM (o del catálogo); la última lleva el residuo. */
function makePallets(group: Group, catalog: BoardSyncCatalog, trailerType: TrailerType | undefined, locked: boolean): Pallet[] {
  const part = catalog.parts.find((p) => normPart(p.code) === group.partCode);
  const partCode = part?.code ?? group.partCode;
  const destinationId = boardDestIdForGm(catalog.destinations, group.gm);
  // Piezas por tarima: las del catálogo del tablero (su ocupación sale de ahí); si la parte no
  // está en el catálogo, la regla GM del planeador.
  let ppp = 0;
  if (part) {
    try {
      ppp = PalletCalculator.piecesPerPallet(part.fillRule);
    } catch {
      ppp = 0;
    }
  }
  if (!(ppp > 0)) ppp = rulePiecesPerPallet(group.partCode, group.gm) ?? 0;
  const count = ppp > 0 ? Math.max(1, Math.ceil(group.pieces / ppp - 1e-9)) : 1;
  let occupancy = 1 / palletsPerTruckFor(group.partCode, group.gm);
  if (part && trailerType) {
    try {
      occupancy = PalletCalculator.palletOccupancy(part.fillRule, trailerType);
    } catch {
      // se queda la ocupación de la regla GM
    }
  }
  const out: Pallet[] = [];
  for (let i = 0; i < count; i++) {
    const pieces = count === 1 ? group.pieces : i < count - 1 ? ppp : group.pieces - ppp * (count - 1);
    out.push({
      id: `w-${crypto.randomUUID()}`,
      partCode,
      destinationId,
      pieces: Math.round(pieces * 1000) / 1000,
      occupancy,
      slotIndex: null,
      locked,
    });
  }
  return out;
}

/**
 * Tarimas para `desired`: conserva las de `current` cuyo grupo no cambió de piezas (y en su
 * orden); los grupos que cambiaron o son nuevos se arman al final.
 */
function reconcilePallets(
  current: Pallet[],
  desired: Map<string, Group>,
  catalog: BoardSyncCatalog,
  trailerType: TrailerType | undefined,
  locked: boolean,
  preserve: boolean,
): Pallet[] {
  const currentGroups = groupPallets(current, catalog.destinations);
  const kept = new Set<string>();
  if (preserve) {
    for (const [key, g] of desired) {
      const c = currentGroups.get(key);
      if (c && same(c.pieces, g.pieces)) kept.add(key);
    }
  }
  const out = current.filter((p) => kept.has(palletKey(p, catalog.destinations)));
  for (const [key, g] of desired) {
    if (kept.has(key) || !(g.pieces > 0)) continue;
    out.push(...makePallets(g, catalog, trailerType, locked));
  }
  return out;
}

const refreshTrailer = (t: Trailer): Trailer => ({
  ...t,
  destinationIds: Array.from(new Set(t.pallets.map((p) => p.destinationId))),
  pallets: t.pallets.map((p, idx) => ({ ...p, slotIndex: idx })),
});

function freshTrailerId(used: Set<string>): string {
  let n = 1;
  while (used.has(`Camión ${n}`)) n++;
  const id = `Camión ${n}`;
  used.add(id);
  return id;
}

/** Pendiente del día en el planeador (todas las rutas con demanda ese día), por parte + destino. */
function dayPending(weekly: WeeklyPlan, items: DemandItem[], day: Ymd): Map<string, Group> {
  const routes = Array.from(new Set(effectiveDemand(items, weekly.moves, day).map((it) => it.routeKey)));
  const out = new Map<string, Group>();
  for (const routeKey of routes) {
    for (const p of pendingPartsFor(weekly, items, day, routeKey)) {
      out.set(partDestKey(p.partCode, p.gmDestination), { partCode: p.partCode, gm: p.gmDestination, pieces: p.pieces });
    }
  }
  return out;
}

export interface BoardFromWeeklyOptions {
  /** false: se arma todo de nuevo (sin conservar acomodo). Por omisión true. */
  preserve?: boolean;
  /** Tipo de remolque si el camión trae uno desconocido. */
  defaultTrailerTypeId?: string;
}

/**
 * Planeador → tablero del día `day`. Con `board` null arma el tablero desde cero. Los trailers
 * del tablero sin camión y vacíos se conservan al final (los agregó Jarek); los que tenían un
 * camión que ya no existe desaparecen.
 */
export function boardFromWeekly(
  board: LoadPlan | null,
  weekly: WeeklyPlan,
  items: DemandItem[],
  day: Ymd,
  catalog: BoardSyncCatalog,
  opts: BoardFromWeeklyOptions = {},
): LoadPlan {
  const preserve = opts.preserve !== false;
  const typesById = new Map(catalog.trailerTypes.map((t) => [t.id, t]));
  const fallbackType = opts.defaultTrailerTypeId && typesById.has(opts.defaultTrailerTypeId)
    ? opts.defaultTrailerTypeId
    : (catalog.trailerTypes[0]?.id ?? '53FT_SECA');
  const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
  const current = board ?? { id: `plan-${iso}`, date: iso, trailers: [], unassigned: [] };
  const byTruck = new Map(current.trailers.filter((t) => t.weeklyTruckId).map((t) => [t.weeklyTruckId!, t]));
  const used = new Set(current.trailers.map((t) => t.id));

  const trailers: Trailer[] = [];
  for (const truck of weekly.trucks.filter((t) => t.day === day)) {
    const existing = byTruck.get(truck.id);
    const typeId = typesById.has(truck.trailerTypeId) ? truck.trailerTypeId : (existing?.typeId ?? fallbackType);
    const pallets = reconcilePallets(existing?.pallets ?? [], groupLines(truck.lines), catalog, typesById.get(typeId), true, preserve);
    trailers.push(
      refreshTrailer({
        id: existing?.id ?? freshTrailerId(used),
        typeId,
        destinationIds: [],
        pallets,
        weeklyTruckId: truck.id,
        ...(isLooseLoad(truck) ? { looseLoad: true } : {}),
      }),
    );
  }
  // Trailers que Jarek agregó en el tablero y siguen vacíos.
  for (const t of current.trailers) if (!t.weeklyTruckId && t.pallets.length === 0) trailers.push(t);

  const unassigned = reconcilePallets(
    current.unassigned,
    dayPending(weekly, items, day),
    catalog,
    typesById.get(fallbackType),
    false,
    preserve,
  ).map((p) => ({ ...p, slotIndex: null, locked: false }));

  return { ...current, date: iso, trailers, unassigned };
}

/** Firma comparable del tablero (trailer, camión, tarimas) para saber si cambió algo. */
export function boardSignature(plan: LoadPlan | null): string {
  if (!plan) return '';
  return JSON.stringify({
    t: plan.trailers.map((t) => [t.id, t.typeId, t.weeklyTruckId ?? '', t.pallets.map((p) => [p.id, p.pieces, p.locked])]),
    u: plan.unassigned.map((p) => [p.id, p.pieces]),
  });
}

/**
 * Trailers que mezclan rutas (no se puede en un tablero ligado: como ROUTE_MISMATCH). La ruta
 * del trailer es la de su camión ese día (si existe) más las de sus tarimas.
 */
export function boardRouteConflicts(board: LoadPlan, weekly: WeeklyPlan, day: Ymd, destinations: Destination[]): string[] {
  const out: string[] = [];
  for (const t of board.trailers) {
    const truck = t.weeklyTruckId ? weekly.trucks.find((x) => x.id === t.weeklyTruckId && x.day === day) : undefined;
    const routes = new Set(Array.from(groupPallets(t.pallets, destinations).values()).map((g) => routeOfGm(g.gm)));
    if (truck) routes.add(truck.routeKey);
    if (routes.size > 1) out.push(t.id);
  }
  return out;
}

/** Tarimas nuevas del tablero para una parte + destino del catálogo (agregar parte). */
export function boardPalletsFor(
  partCode: string,
  destinationId: string,
  pieces: number,
  catalog: BoardSyncCatalog,
  trailerTypeId: string,
): Pallet[] {
  const gm = gmForBoardDest(catalog.destinations, destinationId);
  const type = catalog.trailerTypes.find((t) => t.id === trailerTypeId);
  return makePallets({ partCode: normPart(partCode), gm, pieces }, catalog, type, true).map((p) => ({ ...p, destinationId }));
}

/**
 * Acomoda tarimas nuevas en un tablero ligado: primero en un trailer de la misma ruta con lugar,
 * luego en uno vacío sin camión; lo que no quepa va a "Sin asignar".
 */
export function placeOnBoard(board: LoadPlan, pallets: Pallet[], weekly: WeeklyPlan, day: Ymd, catalog: BoardSyncCatalog): LoadPlan {
  const partsByCode = new Map(catalog.parts.map((p) => [p.code, p]));
  const typesById = new Map(catalog.trailerTypes.map((t) => [t.id, t]));
  const trailers = board.trailers.map((t) => ({ ...t, pallets: [...t.pallets] }));
  const unassigned = [...board.unassigned];
  const routeOf = (t: Trailer): string | null => {
    const truck = t.weeklyTruckId ? weekly.trucks.find((x) => x.id === t.weeklyTruckId && x.day === day) : undefined;
    if (truck) return truck.routeKey;
    const first = t.pallets[0];
    return first ? routeOfGm(gmForBoardDest(catalog.destinations, first.destinationId)) : null;
  };
  for (const pallet of pallets) {
    const route = routeOfGm(gmForBoardDest(catalog.destinations, pallet.destinationId));
    const fits = (t: Trailer) =>
      t.looseLoad === true ||
      (route !== null && isLooseLoad(route) && routeOf(t) === route) ||
      OccupancyCalculator.calculateTrailerOccupancy({ ...t, pallets: [...t.pallets, pallet] }, partsByCode, typesById.get(t.typeId)) <= 1 + 1e-9;
    const target = trailers.find((t) => routeOf(t) === route && fits(t)) ?? trailers.find((t) => routeOf(t) === null && fits(t));
    if (target) target.pallets.push(pallet);
    else unassigned.push({ ...pallet, locked: false, slotIndex: null });
  }
  return { ...board, trailers: trailers.map(refreshTrailer), unassigned };
}

export interface AdvancedFrom {
  fromDay: Ymd;
  partCode: string;
  gmDestination: string;
  pieces: number;
}

export interface SurplusLeft {
  partCode: string;
  gmDestination: string;
  pieces: number;
  /** El destino no se adelanta (Springhill / Factory Zero). */
  noAdvance: boolean;
}

export interface WeeklyFromBoardResult {
  weekly: WeeklyPlan;
  /** Tablero con `weeklyTruckId` en los trailers que estrenaron camión. */
  board: LoadPlan;
  advanced: AdvancedFrom[];
  surplus: SurplusLeft[];
}

/** Piezas no extra por parte + destino en los camiones del día. */
function nonExtraByKey(weekly: WeeklyPlan, day: Ymd): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const t of weekly.trucks) {
    if (t.day !== day) continue;
    for (const l of t.lines) {
      if (l.extra) continue;
      const key = partDestKey(l.partCode, l.gmDestination);
      const g = out.get(key);
      if (g) g.pieces += l.pieces;
      else out.set(key, { partCode: normPart(l.partCode), gm: l.gmDestination, pieces: l.pieces });
    }
  }
  return out;
}

/**
 * Tablero → planeador: aplica al plan semanal lo que cambió en el tablero de `day` entre
 * `prevBoard` y `nextBoard` (por trailer y por parte + destino, en piezas). Así un camión cuyo
 * trailer no se tocó queda igual aunque el tablero y el planeador no coincidieran del todo.
 * - Grupo que cambió: una sola línea fijada con las piezas nuevas (conserva id y moveIds).
 * - Trailer nuevo con carga: estrena camión (ruta de su carga) y se le pone `weeklyTruckId`;
 *   vacío y recién agregado, estrena camión solo si el día tiene una sola ruta.
 * - Trailer que desapareció: su camión se quita (lo que adelantó regresa a su día).
 */
export function weeklyFromBoard(
  weekly: WeeklyPlan,
  items: DemandItem[],
  day: Ymd,
  prevBoard: LoadPlan | null,
  board: LoadPlan,
  destinations: Destination[],
): WeeklyFromBoardResult {
  const dayTrucks = new Map(weekly.trucks.filter((t) => t.day === day).map((t) => [t.id, t]));
  const prevById = new Map((prevBoard?.trailers ?? []).map((t) => [t.id, t]));
  const updated = new Map<string, WeeklyTruck>();
  const created: WeeklyTruck[] = [];
  const gone = new Set<string>();
  /** Línea que creció por parte + destino (ahí se anotan los moves de adelanto). */
  const grownLine = new Map<string, { truckId: string; lineId: string }>();

  const dayRoutes = new Set(Array.from(dayTrucks.values()).map((t) => t.routeKey));
  const soleRoute = dayRoutes.size === 1 ? Array.from(dayRoutes)[0]! : null;
  const nextIds = new Set(board.trailers.map((t) => t.id));
  for (const prev of prevById.values()) {
    if (!nextIds.has(prev.id) && prev.weeklyTruckId && dayTrucks.has(prev.weeklyTruckId)) gone.add(prev.weeklyTruckId);
  }

  const trailers = board.trailers.map((trailer) => {
    const groups = groupPallets(trailer.pallets, destinations);
    const prevTrailer = prevById.get(trailer.id);
    const prevGroups = prevTrailer ? groupPallets(prevTrailer.pallets, destinations) : new Map<string, Group>();
    const existing = trailer.weeklyTruckId ? dayTrucks.get(trailer.weeklyTruckId) : undefined;
    if (!existing && groups.size === 0) {
      // Trailer vacío recién agregado: si el día tiene una sola ruta, estrena camión de esa ruta.
      if (!prevTrailer && soleRoute) {
        const truck: WeeklyTruck = { id: crypto.randomUUID(), day, routeKey: soleRoute, trailerTypeId: trailer.typeId, lines: [] };
        created.push(truck);
        return { ...trailer, weeklyTruckId: truck.id };
      }
      return trailer.weeklyTruckId ? { ...trailer, weeklyTruckId: undefined } : trailer;
    }

    const deltas = new Map<string, Group>();
    for (const key of new Set([...groups.keys(), ...prevGroups.keys()])) {
      const now = groups.get(key);
      const was = prevGroups.get(key);
      // Trailer que estrena camión: todo lo que trae es nuevo para el planeador.
      const d = (now?.pieces ?? 0) - (existing ? (was?.pieces ?? 0) : 0);
      if (!same(d, 0)) deltas.set(key, { ...(now ?? was)!, pieces: d });
    }
    if (existing && deltas.size === 0) return trailer;

    const truck: WeeklyTruck = existing ?? {
      id: crypto.randomUUID(),
      day,
      routeKey: routeOfGm(groups.values().next().value!.gm),
      trailerTypeId: trailer.typeId,
      lines: [],
    };
    const lines: WeeklyLine[] = [];
    const done = new Set<string>();
    for (const l of truck.lines) {
      const key = partDestKey(l.partCode, l.gmDestination);
      const d = deltas.get(key);
      if (!d) {
        lines.push(l);
        continue;
      }
      if (done.has(key)) continue;
      done.add(key);
      const old = truck.lines.filter((x) => partDestKey(x.partCode, x.gmDestination) === key);
      const pieces = Math.max(0, old.reduce((s, x) => s + x.pieces, 0) + d.pieces);
      if (!(pieces > EPS)) continue;
      const moveIds = old.flatMap((x) => x.moveIds ?? []);
      lines.push({
        id: old[0]!.id,
        partCode: d.partCode,
        gmDestination: d.gm,
        pieces,
        pallets: palletsFor(d.partCode, d.gm, pieces),
        pinned: true,
        extra: false,
        ...(moveIds.length ? { moveIds } : {}),
      });
      if (d.pieces > 0) grownLine.set(key, { truckId: truck.id, lineId: old[0]!.id });
    }
    for (const [key, d] of deltas) {
      if (done.has(key) || !(d.pieces > EPS)) continue;
      const line: WeeklyLine = {
        id: crypto.randomUUID(),
        partCode: d.partCode,
        gmDestination: d.gm,
        pieces: d.pieces,
        pallets: palletsFor(d.partCode, d.gm, d.pieces),
        pinned: true,
        extra: false,
      };
      lines.push(line);
      grownLine.set(key, { truckId: truck.id, lineId: line.id });
    }
    const next = { ...truck, lines };
    if (existing) updated.set(truck.id, next);
    else created.push(next);
    return existing ? trailer : { ...trailer, weeklyTruckId: truck.id };
  });

  let next: WeeklyPlan = {
    ...weekly,
    trucks: [...weekly.trucks.map((t) => updated.get(t.id) ?? t), ...created],
  };
  if (gone.size > 0) next = removeTrucks(next, items, gone);

  // Adelanto: lo que subió de una parte y ya pasa de la demanda del día.
  const advanced: AdvancedFrom[] = [];
  const surplus: SurplusLeft[] = [];
  const beforeTotals = nonExtraByKey(weekly, day);
  const afterTotals = nonExtraByKey(next, day);
  const laterDays = next.days.filter((d) => d > day);
  for (const [key, g] of afterTotals) {
    const increase = g.pieces - (beforeTotals.get(key)?.pieces ?? 0);
    if (!(increase > EPS)) continue;
    const demand = effectiveDemand(items, next.moves, day)
      .filter((it) => partDestKey(it.partCode, it.gmDestination) === key)
      .reduce((s, it) => s + it.pieces, 0);
    let want = Math.min(increase, g.pieces - demand);
    if (!(want > EPS)) continue;
    if (!canAdvanceTo(g.gm)) {
      surplus.push({ partCode: g.partCode, gmDestination: g.gm, pieces: want, noAdvance: true });
      continue;
    }
    const route = routeOfGm(g.gm);
    const moveIds: string[] = [];
    for (const from of laterDays) {
      if (want <= EPS) break;
      const pending = pendingPartsFor(next, items, from, route).find((p) => partDestKey(p.partCode, p.gmDestination) === key)?.pieces ?? 0;
      const take = Math.min(want, pending);
      if (!(take > 0)) continue;
      const moves = takeDemand(items, next.moves, from, g.partCode, g.gm, take, day);
      const taken = moves.reduce((s, m) => s + m.pieces, 0);
      if (taken <= 0) continue;
      next = { ...next, moves: [...next.moves, ...moves] };
      moveIds.push(...moves.map((m) => m.id));
      advanced.push({ fromDay: from, partCode: g.partCode, gmDestination: g.gm, pieces: taken });
      want -= taken;
    }
    const target = grownLine.get(key);
    if (moveIds.length > 0 && target) {
      next = {
        ...next,
        trucks: next.trucks.map((t) =>
          t.id !== target.truckId
            ? t
            : {
                ...t,
                lines: t.lines.map((l) => (l.id === target.lineId ? { ...l, moveIds: [...(l.moveIds ?? []), ...moveIds] } : l)),
              },
        ),
      };
    }
    if (want > EPS) surplus.push({ partCode: g.partCode, gmDestination: g.gm, pieces: want, noAdvance: false });
  }

  return { weekly: next, board: { ...board, trailers }, advanced, surplus };
}

/** Firma de un día del planeador (camiones y pendiente) para saber si el tablero debe cambiar. */
export function weeklyDaySignature(weekly: WeeklyPlan, items: DemandItem[], day: Ymd): string {
  return JSON.stringify({
    t: weekly.trucks
      .filter((t) => t.day === day)
      .map((t) => [t.id, t.trailerTypeId, t.lines.map((l) => [normPart(l.partCode), l.gmDestination, l.pieces])]),
    p: Array.from(dayPending(weekly, items, day).entries()).map(([k, g]) => [k, g.pieces]),
  });
}
