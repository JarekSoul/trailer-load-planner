import type { Pallet } from './Pallet';
import type { Trailer } from './Trailer';

export interface LoadPlan {
  id: string;
  date: string;
  trailers: Trailer[];
  unassigned: Pallet[];
}
