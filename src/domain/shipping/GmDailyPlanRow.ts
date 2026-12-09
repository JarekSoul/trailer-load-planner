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
}
