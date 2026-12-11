import type { PackagingSplit } from './PackagingException';

/** Un renglón del Plan del Día GM (una parte, un destino, un número de envío). */
export interface GmDailyPlanRow {
  sn: number;
  customer: 'GMM' | 'GM LLC';
  easCustomerCode: 'PT000118' | 'PT000117';
  easCode: string;
  partCode: string;
  lizhongCode: string;
  pieces: number;
  deliveryDate: string;
  trailerQty: number | '';
  gmDestination: string;
  invoiceNo: string;
  truckGroupKey: string;
  /** Excepción de empaque de este camión: lo que de verdad se mandó (pieces ya es el real). */
  packaging?: PackagingSplit[];
  /** Piezas que el plan traía antes de la excepción; la diferencia con `pieces` queda pendiente. */
  plannedPieces?: number;
  /** Springhill: se redondeó a pallets completos (nunca de menos, a lo más un pallet de más). */
  roundedUp?: boolean;
}
