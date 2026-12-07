export interface Pallet {
  id: string;
  partCode: string;
  destinationId: string;
  pieces: number;
  occupancy: number;
  slotIndex: number | null;
  locked: boolean;
}
