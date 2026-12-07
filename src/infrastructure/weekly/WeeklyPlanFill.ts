/**
 * WeeklyPlanFill — llenado de camiones del plan semanal (funciones puras).
 *
 * - setTruckCount / refillDay: reparten la demanda pendiente del día y ruta;
 *   nunca crean DemandMove. Lo que no cabe queda pendiente.
 * - fillTruck ("Llenar" / "Llenar a la mitad"): pendiente del día → adelanto
 *   de días siguientes (crea moves, respeta canAdvanceTo) → extra opcional.
 * - removeTrucks: quita camiones y regresa a su día lo que adelantaron.
 * - takeDemand: arma los moves para sacar piezas de un día, uno por cubeta
 *   (parte, destino, dueDay) y con tope en lo que la cubeta tiene ese día.
 *
 * Capacidad: una tarima de la parte p ocupa 1 / palletsPerTruckFor(p); lleno
 * a ≥ 1 − 1e-9. Partes sin piezas por tarima se manejan en piezas (1 tarima).
 * Carga suelta (isLooseLoad): sin capacidad; todo lo pedido cabe en el camión
 * (el primero del día se lleva todo: no se parte por capacidad) y Llenar solo
 * carga el pendiente del día (sin adelanto ni extra).
 */

import { resolveGmDestination } from '../edi/GmCodeListAdapter';
import { canAdvanceTo, isLooseLoad, rulePiecesPerPallet } from '../edi/GmShippingRules';
import type { Ymd } from './WeekCalendar';
import {
  effectiveDemand,
  normPart,
  palletsFor,
  partDestKey,
  pendingPartsFor,
  palletsPerTruckFor,
  truckOccupancy,
  type DemandItem,
  type DemandMove,
  type PendingPiecesPart,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from './WeeklyPlanModel';

export type FillResult = {
  plan: WeeklyPlan;
  advancedPieces: number;
  extraPallets: number;
  blockedAdvance: boolean;
  /** fillTruckWithPart: la parte no tiene piezas por tarima; hay que decir cuántas piezas cargar. */
  needsPieces?: boolean;
};

const EPS = 1e-9;

const uid = (): string => crypto.randomUUID();

/** Tarimas completas de la parte que caben hasta llegar a `limit` de ocupación. */
function palletsThatFit(truck: WeeklyTruck, partCode: string, gmDestination: string, limit: number): number {
  const free = limit - truckOccupancy(truck);
  return Math.max(0, Math.floor(free * palletsPerTruckFor(partCode, gmDestination) + EPS));
}

/**
 * Cuántas piezas de una parte caben en el camión hasta `limit`: todas si caben
 * completas; si no, tarimas completas (pallets × ppp). Sin ppp, la parte va en
 * piezas como 1 tarima: entra completa o no entra.
 */
function piecesThatFit(truck: WeeklyTruck, partCode: string, gmDestination: string, pieces: number, limit: number): number {
  if (isLooseLoad(truck)) return Math.max(0, pieces);
  const fit = palletsThatFit(truck, partCode, gmDestination, limit);
  if (fit <= 0 || pieces <= 0) return 0;
  if (palletsFor(partCode, gmDestination, pieces) <= fit) return pieces;
  const ppp = rulePiecesPerPallet(partCode, gmDestination);
  if (!ppp || ppp <= 0) return 0;
  return Math.min(pieces, fit * ppp);
}

function newLine(partCode: string, gmDestination: string, pieces: number, pinned: boolean): WeeklyLine {
  return { id: uid(), partCode: normPart(partCode), gmDestination, pieces, pallets: palletsFor(partCode, gmDestination, pieces), pinned, extra: false };
}

const cloneTruck = (t: WeeklyTruck): WeeklyTruck => ({ ...t, lines: [...t.lines] });

/**
 * Moves para llevar `pieces` de una parte de `fromDay` a `toDay`: uno por
 * cubeta dueDay (la más antigua primero), con tope en lo que cada cubeta
 * tiene ese día según effectiveDemand. Se deben anexar al final de plan.moves.
 * fromDay 'REMOVED' saca de lo quitado; `onlyDueDay` limita a esa cubeta.
 */
export function takeDemand(
  items: DemandItem[],
  moves: DemandMove[],
  fromDay: Ymd | 'REMOVED',
  partCode: string,
  gmDestination: string,
  pieces: number,
  toDay: Ymd | 'REMOVED',
  onlyDueDay?: Ymd,
): DemandMove[] {
  const part = normPart(partCode);
  const buckets = effectiveDemand(items, moves, fromDay)
    .filter((it) => it.partCode === part && it.gmDestination === gmDestination && (onlyDueDay === undefined || it.dueDay === onlyDueDay))
    .sort((a, b) => a.dueDay.localeCompare(b.dueDay));
  const out: DemandMove[] = [];
  let left = pieces;
  for (const b of buckets) {
    if (left <= 0) break;
    const take = Math.min(left, b.pieces);
    if (take <= 0) continue;
    out.push({ id: uid(), partCode: part, gmDestination, pieces: take, fromDay, toDay, dueDay: b.dueDay });
    left -= take;
  }
  return out;
}

/**
 * Borra las líneas no fijadas de la ruta ese día y reparte lo pendiente:
 * partes de mayor a menor en piezas; cada parte completa en el primer camión
 * donde quepa; si no cabe en ninguno, se parte por tarimas llenando en orden.
 */
export function refillDay(plan: WeeklyPlan, items: DemandItem[], day: Ymd, routeKey: string): WeeklyPlan {
  const trucks = plan.trucks.map((t) =>
    t.day === day && t.routeKey === routeKey ? { ...t, lines: t.lines.filter((l) => l.pinned) } : t,
  );
  const stripped: WeeklyPlan = { ...plan, trucks };
  const dayTrucks = trucks.filter((t) => t.day === day && t.routeKey === routeKey);
  if (dayTrucks.length === 0) return stripped;

  for (const p of pendingPartsFor(stripped, items, day, routeKey)) {
    const whole = dayTrucks.find((t) => piecesThatFit(t, p.partCode, p.gmDestination, p.pieces, 1) === p.pieces);
    if (whole) {
      whole.lines.push(newLine(p.partCode, p.gmDestination, p.pieces, false));
      continue;
    }
    let left = p.pieces;
    for (const t of dayTrucks) {
      if (left <= 0) break;
      const take = piecesThatFit(t, p.partCode, p.gmDestination, left, 1);
      if (take <= 0) continue;
      t.lines.push(newLine(p.partCode, p.gmDestination, take, false));
      left -= take;
    }
  }
  return stripped;
}

/**
 * Fija el número de camiones de la ruta ese día. Al subir agrega camiones
 * vacíos y rellena el día; al bajar quita primero los vacíos (los últimos
 * primero) y después los últimos (ver removeTrucks).
 */
export function setTruckCount(
  plan: WeeklyPlan,
  items: DemandItem[],
  day: Ymd,
  routeKey: string,
  count: number,
  trailerTypeId: string,
): WeeklyPlan {
  if (!Number.isFinite(count)) return plan;
  const target = Math.max(0, Math.floor(count));
  const current = plan.trucks.filter((t) => t.day === day && t.routeKey === routeKey);
  if (target === current.length) return plan;

  if (target > current.length) {
    const added: WeeklyTruck[] = Array.from({ length: target - current.length }, () => ({
      id: uid(),
      day,
      routeKey,
      trailerTypeId,
      lines: [],
    }));
    return refillDay({ ...plan, trucks: [...plan.trucks, ...added] }, items, day, routeKey);
  }

  let toRemove = current.length - target;
  const removed = new Set<string>();
  for (const t of [...current].reverse()) {
    if (toRemove === 0) break;
    if (t.lines.length === 0) {
      removed.add(t.id);
      toRemove--;
    }
  }
  for (const t of [...current].reverse()) {
    if (toRemove === 0) break;
    if (!removed.has(t.id)) {
      removed.add(t.id);
      toRemove--;
    }
  }
  return removeTrucks(plan, items, removed);
}

/**
 * Un camión más de la ruta ese día (como subir el conteo en uno: se rellena el
 * día con su pendiente). Regresa el plan y el id del camión nuevo.
 */
export function addTruck(
  plan: WeeklyPlan,
  items: DemandItem[],
  day: Ymd,
  routeKey: string,
  trailerTypeId: string,
): { plan: WeeklyPlan; truckId: string } {
  const count = plan.trucks.filter((t) => t.day === day && t.routeKey === routeKey).length;
  const before = new Set(plan.trucks.map((t) => t.id));
  const next = setTruckCount(plan, items, day, routeKey, count + 1, trailerTypeId);
  const added = next.trucks.find((t) => !before.has(t.id))!;
  return { plan: next, truckId: added.id };
}

/**
 * Moves que regresan a su día de origen la demanda que adelantaron las líneas
 * de los camiones quitados (las que traen moveIds). Por línea: los moves que
 * la trajeron, del más nuevo al más viejo, con tope en las piezas de la línea;
 * un move por (día de origen, dueDay) con tope en lo que esa cubeta tiene en
 * el día del camión. Se anexan al final de plan.moves.
 */
function reverseAdvances(items: DemandItem[], moves: DemandMove[], removed: WeeklyTruck[]): DemandMove[] {
  const out: DemandMove[] = [];
  const byId = new Map(moves.map((m) => [m.id, m]));
  for (const truck of removed) {
    for (const line of truck.lines) {
      if (line.extra || !line.moveIds?.length) continue;
      const want = new Map<string, { fromDay: Ymd | 'REMOVED'; dueDay: Ymd; pieces: number }>();
      let budget = line.pieces;
      for (const id of [...line.moveIds].reverse()) {
        if (budget <= 0) break;
        const m = byId.get(id);
        if (!m || m.toDay !== truck.day || m.fromDay === truck.day) continue;
        const take = Math.min(budget, m.pieces);
        if (take <= 0) continue;
        budget -= take;
        const key = `${m.fromDay}|||${m.dueDay}`;
        const w = want.get(key);
        if (w) w.pieces += take;
        else want.set(key, { fromDay: m.fromDay, dueDay: m.dueDay, pieces: take });
      }
      const part = normPart(line.partCode);
      for (const w of want.values()) {
        const bucket = effectiveDemand(items, [...moves, ...out], truck.day).find(
          (it) => it.partCode === part && it.gmDestination === line.gmDestination && it.dueDay === w.dueDay,
        );
        const pieces = Math.min(w.pieces, bucket?.pieces ?? 0);
        if (pieces <= 0) continue;
        out.push({ id: uid(), partCode: part, gmDestination: line.gmDestination, pieces, fromDay: truck.day, toDay: w.fromDay, dueDay: w.dueDay });
      }
    }
  }
  return out;
}

/**
 * Quita esos camiones. Su carga del mismo día vuelve a pendiente de ese día;
 * lo que adelantaron de otros días (líneas con moveIds) regresa a su día.
 */
export function removeTrucks(plan: WeeklyPlan, items: DemandItem[], truckIds: Set<string>): WeeklyPlan {
  const removed = plan.trucks.filter((t) => truckIds.has(t.id));
  if (removed.length === 0) return plan;
  const back = reverseAdvances(items, plan.moves, removed);
  return {
    ...plan,
    trucks: plan.trucks.filter((t) => !truckIds.has(t.id)),
    moves: back.length > 0 ? [...plan.moves, ...back] : plan.moves,
  };
}

/**
 * Extra por mayor residuo: la fracción libre se reparte en proporción a la
 * demanda semanal del EDI de cada parte de la ruta, en tarimas completas
 * (piezas = tarimas × ppp). Partes sin piezas por tarima se omiten.
 */
function addExtra(truck: WeeklyTruck, items: DemandItem[], limit: number): number {
  const weekly = new Map<string, PendingPiecesPart>();
  for (const it of items) {
    if (it.routeKey !== truck.routeKey || !(it.pieces > 0)) continue;
    const ppp = rulePiecesPerPallet(it.partCode, it.gmDestination);
    if (!ppp || ppp <= 0) continue;
    const key = partDestKey(it.partCode, it.gmDestination);
    const e = weekly.get(key);
    if (e) e.pieces += it.pieces;
    else weekly.set(key, { partCode: normPart(it.partCode), gmDestination: it.gmDestination, pieces: it.pieces });
  }
  const parts = Array.from(weekly.values()).sort((a, b) => a.partCode.localeCompare(b.partCode) || a.gmDestination.localeCompare(b.gmDestination));
  const total = parts.reduce((s, p) => s + p.pieces, 0);
  const free = limit - truckOccupancy(truck);
  if (total <= 0 || free <= EPS) return 0;

  const alloc = parts.map((p) => {
    const quota = (free * p.pieces) / total * palletsPerTruckFor(p.partCode, p.gmDestination);
    const floor = Math.floor(quota + EPS);
    return { part: p, pallets: floor, remainder: quota - floor };
  });
  let used = alloc.reduce((s, a) => s + a.pallets / palletsPerTruckFor(a.part.partCode, a.part.gmDestination), 0);
  // Residuos: de mayor a menor, una tarima más mientras quepa; se repite hasta que ninguna quepa.
  const order = [...alloc].sort((a, b) => b.remainder - a.remainder);
  let added = true;
  while (added) {
    added = false;
    for (const a of order) {
      const cost = 1 / palletsPerTruckFor(a.part.partCode, a.part.gmDestination);
      if (used + cost <= free + EPS) {
        a.pallets++;
        used += cost;
        added = true;
      }
    }
  }

  let extraPallets = 0;
  for (const a of alloc) {
    if (a.pallets <= 0) continue;
    const ppp = rulePiecesPerPallet(a.part.partCode, a.part.gmDestination)!;
    truck.lines.push({
      id: uid(),
      partCode: a.part.partCode,
      gmDestination: a.part.gmDestination,
      pieces: a.pallets * ppp,
      pallets: a.pallets,
      pinned: true,
      extra: true,
    });
    extraPallets += a.pallets;
  }
  return extraPallets;
}

/**
 * "Llenar" (target 1) / "Llenar a la mitad" (target 0.5):
 *  1. pendiente del mismo día (líneas sin fijar);
 *  2. pendiente de los días siguientes, del más cercano al más lejano, solo si
 *     canAdvanceTo(destino); crea moves al final de plan.moves y líneas fijadas.
 *     Si la regla lo impide → blockedAdvance;
 *  3. si allowExtra, tarimas extra fijadas (ver addExtra).
 */
export function fillTruck(plan: WeeklyPlan, items: DemandItem[], truckId: string, target: 1 | 0.5, allowExtra: boolean): FillResult {
  const idx = plan.trucks.findIndex((t) => t.id === truckId);
  if (idx < 0) return { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };

  const truck = cloneTruck(plan.trucks[idx]!);
  const trucks = [...plan.trucks];
  trucks[idx] = truck;
  let work: WeeklyPlan = { ...plan, trucks, moves: [...plan.moves] };
  const isFull = () => truckOccupancy(truck) >= target - EPS;

  // 1. Pendiente del mismo día.
  for (const p of pendingPartsFor(work, items, truck.day, truck.routeKey)) {
    if (isFull()) break;
    const take = piecesThatFit(truck, p.partCode, p.gmDestination, p.pieces, target);
    if (take > 0) truck.lines.push(newLine(p.partCode, p.gmDestination, take, false));
  }
  // Carga suelta: no hay meta de llenado; no se adelanta ni se agrega extra.
  if (isLooseLoad(truck)) return { plan: work, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };

  // 2. Adelanto de los días siguientes.
  let advancedPieces = 0;
  let blockedAdvance = false;
  const dayIdx = work.days.indexOf(truck.day);
  const laterDays = dayIdx >= 0 ? work.days.slice(dayIdx + 1) : work.days.filter((d) => d > truck.day);
  for (const from of laterDays) {
    if (isFull()) break;
    for (const p of pendingPartsFor(work, items, from, truck.routeKey)) {
      if (isFull()) break;
      if (!canAdvanceTo(p.gmDestination)) {
        blockedAdvance = true;
        continue;
      }
      const want = piecesThatFit(truck, p.partCode, p.gmDestination, p.pieces, target);
      if (want <= 0) continue;
      const moves = takeDemand(items, work.moves, from, p.partCode, p.gmDestination, want, truck.day);
      const taken = moves.reduce((s, m) => s + m.pieces, 0);
      if (taken <= 0) continue;
      work = { ...work, moves: [...work.moves, ...moves] };
      truck.lines.push({ ...newLine(p.partCode, p.gmDestination, taken, true), moveIds: moves.map((m) => m.id) });
      advancedPieces += taken;
    }
  }

  // 3. Extra.
  const extraPallets = allowExtra && !isFull() ? addExtra(truck, items, target) : 0;

  return { plan: work, advancedPieces, extraPallets, blockedAdvance };
}

export interface FillWithPartOptions {
  /** El usuario confirmó adelantar un destino que normalmente no se adelanta. */
  allowAdvance?: boolean;
  /**
   * Piezas a cargar (partes sin piezas por tarima): pendiente → adelanto →
   * extra hasta juntar esas piezas, sin revisar la capacidad.
   */
  pieces?: number;
}

/**
 * "Llenar" / "Llenar a la mitad" con una parte elegida por el usuario:
 *  1. su pendiente del día del camión (línea sin fijar);
 *  2. su pendiente de los días siguientes (más cercano primero): moves al final
 *     de plan.moves y líneas fijadas con moveIds. Si el destino no se adelanta
 *     y no hay allowAdvance → blockedAdvance (solo si había algo que traer);
 *  3. lo que falte para la meta en tarimas completas como extra (azul), aunque
 *     pase la demanda de la semana (el usuario ya eligió la pieza).
 * Sin piezas por tarima y sin opts.pieces → needsPieces, plan igual.
 * Si no se agrega nada regresa el mismo plan.
 */
export function fillTruckWithPart(
  plan: WeeklyPlan,
  items: DemandItem[],
  truckId: string,
  target: 1 | 0.5,
  partCode: string,
  gmDestination: string,
  opts: FillWithPartOptions = {},
): FillResult {
  const none: FillResult = { plan, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
  const idx = plan.trucks.findIndex((t) => t.id === truckId);
  if (idx < 0) return none;
  const part = normPart(partCode);
  const key = partDestKey(part, gmDestination);
  const ppp = rulePiecesPerPallet(part, gmDestination);
  const byPieces = opts.pieces !== undefined;
  if (!byPieces && (!ppp || ppp <= 0)) return { ...none, needsPieces: true };
  const budget = byPieces ? Math.max(0, Math.floor(opts.pieces!)) : 0;

  const truck = cloneTruck(plan.trucks[idx]!);
  const trucks = [...plan.trucks];
  trucks[idx] = truck;
  let work: WeeklyPlan = { ...plan, trucks, moves: [...plan.moves] };
  let loaded = 0;
  const done = () => (byPieces ? loaded >= budget : truckOccupancy(truck) >= target - EPS);
  const take = (available: number) =>
    byPieces ? Math.min(available, budget - loaded) : piecesThatFit(truck, part, gmDestination, available, target);
  const pendingOf = (day: Ymd) =>
    pendingPartsFor(work, items, day, truck.routeKey).find((p) => partDestKey(p.partCode, p.gmDestination) === key)?.pieces ?? 0;

  // 1. Pendiente del mismo día.
  const today = take(pendingOf(truck.day));
  if (today > 0) {
    truck.lines.push(newLine(part, gmDestination, today, false));
    loaded += today;
  }
  // Carga suelta sin piezas pedidas: no hay meta de llenado; solo el pendiente de hoy.
  if (!byPieces && isLooseLoad(truck)) {
    return truck.lines.length === plan.trucks[idx]!.lines.length ? none : { plan: work, advancedPieces: 0, extraPallets: 0, blockedAdvance: false };
  }

  // 2. Adelanto de los días siguientes.
  let advancedPieces = 0;
  let blockedAdvance = false;
  const dayIdx = work.days.indexOf(truck.day);
  const laterDays = dayIdx >= 0 ? work.days.slice(dayIdx + 1) : work.days.filter((d) => d > truck.day);
  for (const from of laterDays) {
    if (done()) break;
    const want = take(pendingOf(from));
    if (want <= 0) continue;
    if (!opts.allowAdvance && !canAdvanceTo(gmDestination)) {
      blockedAdvance = true;
      break;
    }
    const moves = takeDemand(items, work.moves, from, part, gmDestination, want, truck.day);
    const taken = moves.reduce((s, m) => s + m.pieces, 0);
    if (taken <= 0) continue;
    work = { ...work, moves: [...work.moves, ...moves] };
    truck.lines.push({ ...newLine(part, gmDestination, taken, true), moveIds: moves.map((m) => m.id) });
    advancedPieces += taken;
    loaded += taken;
  }

  // 3. Extra de la misma parte hasta la meta.
  let extraPallets = 0;
  if (!done()) {
    const pieces = byPieces ? budget - loaded : palletsThatFit(truck, part, gmDestination, target) * ppp!;
    if (pieces > 0) {
      const pallets = palletsFor(part, gmDestination, pieces);
      truck.lines.push({ id: uid(), partCode: part, gmDestination, pieces, pallets, pinned: true, extra: true });
      extraPallets = pallets;
    }
  }

  if (truck.lines.length === plan.trucks[idx]!.lines.length) return { ...none, blockedAdvance };
  return { plan: work, advancedPieces, extraPallets, blockedAdvance };
}

/**
 * "+ Agregar pieza" (Ronda 5): mete `pieces` piezas de una parte en ese camión, haya o no
 * demanda del EDI. Primero cubre el pendiente de esa parte en el día del camión (línea fijada,
 * no extra); lo demás va como extra (azul, fijada). No adelanta de otros días ni revisa la
 * capacidad (la UI avisa el sobrecupo antes). Piezas ≤ 0, camión inexistente o destino de otra
 * ruta → el mismo plan.
 */
export function addPieceToTruck(
  plan: WeeklyPlan,
  items: DemandItem[],
  truckId: string,
  partCode: string,
  gmDestination: string,
  pieces: number,
): WeeklyPlan {
  const n = Math.floor(pieces);
  const idx = plan.trucks.findIndex((t) => t.id === truckId);
  if (!(n > 0) || idx < 0) return plan;
  const truck = cloneTruck(plan.trucks[idx]!);
  if (resolveGmDestination(gmDestination).truckGroupKey !== truck.routeKey) return plan;
  const part = normPart(partCode);
  const key = partDestKey(part, gmDestination);
  const pending =
    pendingPartsFor(plan, items, truck.day, truck.routeKey).find((p) => partDestKey(p.partCode, p.gmDestination) === key)?.pieces ?? 0;
  const covered = Math.min(n, pending);
  if (covered > 0) truck.lines.push(newLine(part, gmDestination, covered, true));
  const extra = n - covered;
  if (extra > 0) truck.lines.push({ ...newLine(part, gmDestination, extra, true), extra: true });
  const trucks = [...plan.trucks];
  trucks[idx] = truck;
  return { ...plan, trucks };
}
