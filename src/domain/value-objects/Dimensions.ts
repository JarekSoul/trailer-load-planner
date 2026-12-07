import { InvalidFillRuleError } from '../errors';

export class Dimensions {
  readonly lengthIn: number;
  readonly widthIn: number;

  private constructor(lengthIn: number, widthIn: number) {
    this.lengthIn = lengthIn;
    this.widthIn = widthIn;
  }

  static create(lengthIn: number, widthIn: number): Dimensions {
    if (!Number.isFinite(lengthIn) || lengthIn <= 0 || !Number.isFinite(widthIn) || widthIn <= 0) {
      throw new InvalidFillRuleError(
        `Las dimensiones deben ser mayores a 0 (recibido: ${lengthIn} x ${widthIn} in).`,
      );
    }
    return new Dimensions(lengthIn, widthIn);
  }
}
