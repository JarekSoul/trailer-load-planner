import { DomainError } from './DomainError';

export class DestinationNotAllowedError extends DomainError {
  readonly partCode: string;
  readonly destinationId: string;

  constructor(partCode: string, destinationId: string) {
    super(
      'DESTINATION_NOT_ALLOWED',
      `El número de parte "${partCode}" no tiene permitido el destino "${destinationId}".`,
    );
    this.name = 'DestinationNotAllowedError';
    this.partCode = partCode;
    this.destinationId = destinationId;
  }
}
