import { canAdvanceTo, isLooseLoad, rulePiecesPerPallet } from '@domain/shipping/GmShippingRules';
import { gmDestinationsForRoute } from '@domain/shipping/GmCodes';
import { type DemandItem, type WeeklyPlan } from '@domain/weekly/WeeklyPlanModel';
import { type MoveSource, type MoveTarget } from '@domain/weekly/WeeklyPlanMoves';
import { type Ymd } from '@domain/weekly/WeekCalendar';
import { ruleForRoute } from '@presentation/components/weekly/weekLabels';

export const EPS = 1e-9;
export const fmt = (n: number) => n.toLocaleString('es-MX');


/** "Agregar camión hoy y cargar": el camión se crea al mover (un solo paso de deshacer). */
export interface NewTruck {
  day: Ymd;
  routeKey: string;
}

/**
 * Paso en curso de un movimiento: elegir a dónde va hoy ("Pasar a hoy"), elegir cantidad o
 * confirmar avisos. Con `newTruck`, `dst` es el camión de una simulación.
 */
export type MoveFlow =
  | { step: 'dest'; src: MoveSource; routeKey: string; partCode: string }
  | {
      step: 'qty';
      src: MoveSource;
      dst: MoveTarget;
      partCode: string;
      destLabel: string;
      options: { half?: number; full?: number; all: number };
      /** Carga suelta: también se elige en tarimas. */
      piecesPerPallet?: number;
      newTruck?: NewTruck;
    }
  | {
      step: 'confirm';
      src: MoveSource;
      dst: MoveTarget;
      advance: boolean;
      overCapacityPct: number | null;
      newTruck?: NewTruck;
    };

/** Piezas por tarima para elegir en tarimas: solo destinos de carga suelta (Springhill / Factory Zero). */
export function loosePiecesPerPallet(partCode: string, gmDestination: string): number | undefined {
  return isLooseLoad(gmDestination) ? rulePiecesPerPallet(partCode, gmDestination) : undefined;
}

export const NEW_TRUCK_KEY = 'nuevo';
export const PENDING_KEY = 'pendiente';

/** Llenar con una pieza: elegir la pieza o confirmar el adelanto de un destino sin adelanto. */
export type FillFlow =
  | { step: 'pick'; truckId: string; routeKey: string; name: string; target: 1 | 0.5 }
  | {
      step: 'confirm';
      truckId: string;
      target: 1 | 0.5;
      partCode: string;
      gmDestination: string;
      pieces?: number;
    };

/** "+ Agregar pieza": elegir pieza y cantidad, o confirmar el sobrecupo. */
export type AddFlow =
  | { step: 'pick'; routeKey: string }
  | { step: 'confirm'; routeKey: string; truckId: string | null; partCode: string; gmDestination: string; pieces: number; pct: number };

/** Destinos GM de la ruta: los de las reglas; si no hay, los que aparecen en demanda o camiones. */
export function routeDestinations(plan: WeeklyPlan, items: DemandItem[], routeKey: string): string[] {
  const known = gmDestinationsForRoute(routeKey);
  if (known.length > 0) return known;
  const dests = new Set<string>();
  items.forEach((it) => it.routeKey === routeKey && dests.add(it.gmDestination));
  plan.trucks.forEach((t) => t.routeKey === routeKey && t.lines.forEach((l) => dests.add(l.gmDestination)));
  return Array.from(dests).sort();
}

/** ¿La ruta tiene algún destino (demandado o cargado) que no se puede adelantar? */
export function routeBlocksAdvance(plan: WeeklyPlan, items: DemandItem[], routeKey: string): boolean {
  if (ruleForRoute(routeKey)?.canAdvance === false) return true;
  const dests = new Set<string>();
  items.forEach((it) => it.routeKey === routeKey && dests.add(it.gmDestination));
  plan.trucks.forEach(
    (t) => t.routeKey === routeKey && t.lines.forEach((l) => dests.add(l.gmDestination)),
  );
  return Array.from(dests).some((d) => !canAdvanceTo(d));
}
