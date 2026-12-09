import type { EdiOrder } from '@domain/shipping/EdiOrder';

/** Llave de rechazo del modal EDI: parte + destino (slug). */
export const rejectionKey = (o: Pick<EdiOrder, 'partCode' | 'destinationId'>): string =>
  `${o.partCode}|||${o.destinationId}`;

/**
 * Demanda por fecha sin los pedidos rechazados en el modal, para que el
 * planeador semanal no vea lo que Jarek ya descartó. Las fechas que quedan
 * vacías se conservan (con []).
 */
export function filterRejectedDemand(
  demandByDate: Record<string, EdiOrder[]>,
  rejectedKeys: ReadonlySet<string>,
): Record<string, EdiOrder[]> {
  if (rejectedKeys.size === 0) return demandByDate;
  const out: Record<string, EdiOrder[]> = {};
  for (const [date, orders] of Object.entries(demandByDate)) {
    out[date] = orders.filter((o) => !rejectedKeys.has(rejectionKey(o)));
  }
  return out;
}
