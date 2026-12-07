import { DomainError } from '../errors';

export const OCCUPANCY_EPSILON = 1e-6;

export class Occupancy {
  readonly fraction: number;

  private constructor(fraction: number) {
    this.fraction = fraction;
  }

  static fromFraction(fraction: number): Occupancy {
    if (!Number.isFinite(fraction) || fraction < 0) {
      throw new DomainError(
        'INVALID_OCCUPANCY',
        `La ocupación debe ser un número mayor o igual a 0 (recibido: ${fraction}).`,
      );
    }
    return new Occupancy(fraction);
  }

  get percentage(): number {
    return Math.round(this.fraction * 1000) / 10;
  }

  get isOverCapacity(): boolean {
    return this.fraction > 1 + OCCUPANCY_EPSILON;
  }

  get remainingFraction(): number {
    return Math.max(0, 1 - this.fraction);
  }

  formatPercent(): string {
    const pct = this.fraction * 100;
    return Number.isInteger(Math.round(pct * 10) / 10)
      ? `${Math.round(pct)} %`
      : `${(Math.round(pct * 10) / 10).toFixed(1)} %`;
  }
}
