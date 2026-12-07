import { DomainError } from './DomainError';

export class TooManyDestinationsError extends DomainError {
  readonly trailerId: string;
  readonly destinationCount: number;
  readonly maxDestinations: number;

  constructor(trailerId: string, destinationCount: number, maxDestinations: number) {
    super(
      'TOO_MANY_DESTINATIONS',
      `El trailer "${trailerId}" tiene ${destinationCount} destinos y el máximo permitido es ${maxDestinations}.`,
    );
    this.name = 'TooManyDestinationsError';
    this.trailerId = trailerId;
    this.destinationCount = destinationCount;
    this.maxDestinations = maxDestinations;
  }
}
