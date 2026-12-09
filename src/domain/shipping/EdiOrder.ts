/** Un renglón de demanda del EDI: cuántas piezas de una parte van a un destino. */
export interface EdiOrder {
  partCode: string;
  destinationName: string;
  destinationId: string;
  pieces: number;
}
