/**
 * Atajos de "¿Cuánto adelantar?" en EdiImportModal, en piezas que se agregan a lo que ya
 * se pide hoy. `capacity` = piezas por camión de la parte (regla de la parte); todo se topa
 * en `available` (lo disponible de la semana).
 */
export interface AdvancePresets {
  /** Llegar al siguiente medio camión (capacidad / 2). */
  half?: number;
  /** Llegar al siguiente camión completo (antes "1 cam."). */
  full?: number;
  /** Camión completo + otro camión (antes "2 cam."). */
  two?: number;
}

/** Piezas para llegar a la siguiente marca de `unit` sobre `today` (si ya está justo, una más). */
function toNextMark(today: number, unit: number): number {
  if (today > 0 && today % unit === 0) return unit;
  return Math.max(1, Math.ceil(today / unit)) * unit - today;
}

const cap = (n: number, available: number) => Math.max(0, Math.min(Math.floor(n), available));

/**
 * Medio camión / camión completo / 2 camiones. Sin capacidad conocida: ninguno (solo
 * 0 / Todo / pzs). Se omiten los que dan 0 y los que repiten a "Camión completo".
 */
export function advancePresets(todayPieces: number, capacity: number, available: number): AdvancePresets {
  if (!(capacity > 0) || available <= 0) return {};
  const today = Math.max(0, todayPieces);
  const fullRaw = toNextMark(today, capacity);
  const halfUnit = Math.max(1, Math.floor(capacity / 2));
  const full = cap(fullRaw, available);
  const half = cap(toNextMark(today, halfUnit), available);
  const two = cap(fullRaw + capacity, available);
  const out: AdvancePresets = {};
  if (full > 0) out.full = full;
  if (half > 0 && half !== full) out.half = half;
  if (two > 0 && two !== full) out.two = two;
  return out;
}

/** "N camiones" (N ≥ 3): camión completo + (N − 1) × capacidad, topado. undefined si N no vale. */
export function nTrucksPieces(
  todayPieces: number,
  capacity: number,
  available: number,
  n: number,
): number | undefined {
  if (!(capacity > 0) || !Number.isInteger(n) || n < 3) return undefined;
  return cap(toNextMark(Math.max(0, todayPieces), capacity) + (n - 1) * capacity, available);
}
