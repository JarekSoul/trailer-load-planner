import { DomainError } from '../errors';

export class Quantity {
  readonly value: number;

  private constructor(value: number) {
    this.value = value;
  }

  static create(value: number): Quantity {
    if (!Number.isFinite(value) || value < 0) {
      throw new DomainError(
        'INVALID_QUANTITY',
        `La cantidad de piezas debe ser un número mayor o igual a 0 (recibido: ${value}).`,
      );
    }
    return new Quantity(value);
  }
}
