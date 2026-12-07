import type { Pallet } from './Pallet';

export interface Trailer {
  id: string;
  typeId: string;
  destinationIds: string[];
  pallets: Pallet[];
  /** Camión del planeador semanal que este trailer representa (sincronía Plan del día ↔ Planeador). */
  weeklyTruckId?: string;
  /**
   * Carga suelta: el camión no tiene capacidad (normalmente no se llena; se cuenta el número de
   * pallets enviados). Sin sobrecupo aunque la ocupación pase de 100 %.
   */
  looseLoad?: boolean;
}
