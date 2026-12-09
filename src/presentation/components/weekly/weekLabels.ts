import { GM_SHIPPING_RULES, type GmShippingRule } from '@domain/shipping/GmShippingRules';
import { knownGmDestinations } from '@domain/shipping/GmCodes';
import { type Ymd } from '@domain/weekly/WeekCalendar';

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function toDate(ymd: Ymd): Date {
  return new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
}

/** "LUN 30", "MAR 1" */
export function dayLabel(ymd: Ymd): string {
  const d = toDate(ymd);
  return `${WEEKDAYS[d.getDay()]!.toUpperCase()} ${d.getDate()}`;
}

/** "Semana del lun 30 nov" */
export function weekTitle(monday: Ymd | undefined): string {
  if (!monday) return 'Semana';
  const d = toDate(monday);
  return `Semana del ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function ruleForRoute(routeKey: string): GmShippingRule | undefined {
  return GM_SHIPPING_RULES.find((r) => r.truckGroupKey === routeKey);
}

export function routeLabel(routeKey: string): string {
  const rule = ruleForRoute(routeKey);
  if (rule) return rule.label;
  // Destino GM conocido sin regla (Auburn): su nombre ("Auburn Hills"); si no, la llave tal cual.
  const known = knownGmDestinations().find((m) => m.truckGroupKey === routeKey);
  return known ? shortGmName(known.gmCode) : routeKey;
}

export function isFedexRoute(routeKey: string): boolean {
  return ruleForRoute(routeKey)?.transport === 'fedex';
}

/**
 * Orden de columnas: rutas de camión según las reglas, luego desconocidas (orden alfabético),
 * al final FedEx (en el orden de las reglas).
 */
export function sortRoutes(routeKeys: Iterable<string>): string[] {
  const rank = (r: string): number => {
    const idx = GM_SHIPPING_RULES.findIndex((rule) => rule.truckGroupKey === r);
    if (isFedexRoute(r)) return 1000 + idx;
    return idx < 0 ? 500 : idx;
  };
  return Array.from(new Set(routeKeys)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function trucksText(n: number): string {
  return `${n} ${n === 1 ? 'camión' : 'camiones'}`;
}

/** Chip de bloque: "parte · N tar · N pzs" */
export function chipText(partCode: string, pallets: number, pieces: number): string {
  return `${partCode} · ${pallets} tar · ${pieces.toLocaleString('es-MX')} pzs`;
}

/** Aviso al adelantar un destino que normalmente no se adelanta (Springhill / Factory Zero). */
export const ADVANCE_CONFIRM = 'Este destino normalmente no se adelanta. ¿Adelantar de todos modos?';

/** Camión de carga suelta (Springhill / Factory Zero): no tiene capacidad, no se llena. */
export const LOOSE_NO_FILL = 'Springhill / Factory Zero normalmente no se llena: se cuenta el No. de pallets enviados';

/**
 * Razón de "No se llena (carga suelta)" por ruta: Springhill / Factory Zero como siempre; las
 * rutas sin capacidad registrada (Fort Wayne, Orion, Burton, Auburn, nuevas) lo dicen (Ronda 5).
 */
export function looseNoFillText(routeKey: string): string {
  const rule = ruleForRoute(routeKey);
  if (rule?.looseLoad) return LOOSE_NO_FILL;
  return `${routeLabel(routeKey)} no tiene capacidad de camión registrada (no se inventa): se cuenta el No. de pallets enviados`;
}

/** Días anteriores a hoy (Ronda 5): su carga se marca "✓ Ya enviada". Solo informativo. */
export function isPastDay(day: Ymd, today: Ymd): boolean {
  return day < today;
}

export const ALREADY_SENT = '✓ Ya enviada';

/** Aviso al agregar una pieza que deja el camión arriba de 100 %. */
export function overCapacityAddConfirm(pct: number): string {
  return `El camión queda en ${pct} % (sobrecupo). ¿Agregar de todos modos?`;
}

/** "N pallets enviados" (carga suelta). */
export function palletsSentText(n: number): string {
  return `${n.toLocaleString('es-MX')} ${n === 1 ? 'pallet enviado' : 'pallets enviados'}`;
}

/** "Springhill" de "GM SPRINGHILL" (desglose de pallets por destino). */
export function shortGmName(gmDestination: string): string {
  const name = gmDestination.replace(/^GM\s+/i, '').trim().toLowerCase();
  return name.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/** Aviso al dejar un camión arriba de 100 %. */
export function overCapacityConfirm(pct: number): string {
  return `El camión queda en ${pct} % (sobrecupo). ¿Mover de todos modos?`;
}

/** Aviso cuando el plan de un día cambió después de descargarlo (Ronda 4c, informativo). */
export const CHANGED_AFTER_DOWNLOAD = 'Cambió después de descargar: vuelve a descargar para actualizar los documentos';

/** "01 dic, 10:32" (hora de la última descarga del Plan del Día GM). */
export function formatDownloadedAt(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
