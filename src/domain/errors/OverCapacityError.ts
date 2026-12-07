import { DomainError } from './DomainError';

export class OverCapacityError extends DomainError {
  readonly trailerId: string;
  readonly occupancy: number;

  constructor(trailerId: string, occupancy: number) {
    const pct = Math.round(occupancy * 1000) / 10;
    super(
      'OVER_CAPACITY',
      `El trailer "${trailerId}" excede su capacidad máxima (${pct}% > 100%).`,
    );
    this.name = 'OverCapacityError';
    this.trailerId = trailerId;
    this.occupancy = occupancy;
  }
}
