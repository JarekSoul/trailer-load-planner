import { DomainError } from './DomainError';

export class InvalidFillRuleError extends DomainError {
  constructor(message: string) {
    super('INVALID_FILL_RULE', message);
    this.name = 'InvalidFillRuleError';
  }
}
