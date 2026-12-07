import type { LoadPlan, PartNumber, Trailer, TrailerType } from '../entities';
import {
  DestinationNotAllowedError,
  DomainError,
  OverCapacityError,
  TooManyDestinationsError,
} from '../errors';
import { OCCUPANCY_EPSILON } from '../value-objects';
import { OccupancyCalculator } from './OccupancyCalculator';

export interface ValidationIssue {
  code: string;
  message: string;
  trailerId?: string;
}

export interface TrailerValidationResult {
  valid: boolean;
  occupancy: number;
  destinationIds: string[];
  issues: ValidationIssue[];
}

export interface PlanValidationResult {
  valid: boolean;
  trailerResults: Record<string, TrailerValidationResult>;
  issues: ValidationIssue[];
}

export const LoadValidator = {
  collectTrailerDestinationIds(trailer: Trailer): string[] {
    const seen = new Set<string>();
    for (const id of trailer.destinationIds) {
      if (id) seen.add(id);
    }
    for (const pallet of trailer.pallets) {
      if (pallet.destinationId) seen.add(pallet.destinationId);
    }
    return Array.from(seen);
  },

  validateTrailer(
    trailer: Trailer,
    trailerType: TrailerType,
    partsByCode: Map<string, PartNumber>,
  ): TrailerValidationResult {
    const issues: ValidationIssue[] = [];
    const occupancy = OccupancyCalculator.calculateTrailerOccupancy(
      trailer,
      partsByCode,
      trailerType,
    );
    const destinationIds = this.collectTrailerDestinationIds(trailer);

    if (!trailer.looseLoad && occupancy > 1 + OCCUPANCY_EPSILON) {
      const err = new OverCapacityError(trailer.id, occupancy);
      issues.push({ code: err.code, message: err.message, trailerId: trailer.id });
    }

    if (destinationIds.length > trailerType.maxDestinations) {
      const err = new TooManyDestinationsError(
        trailer.id,
        destinationIds.length,
        trailerType.maxDestinations,
      );
      issues.push({ code: err.code, message: err.message, trailerId: trailer.id });
    }

    const checkedPairs = new Set<string>();
    for (const pallet of trailer.pallets) {
      const pairKey = `${pallet.partCode}::${pallet.destinationId}`;
      if (checkedPairs.has(pairKey)) continue;
      checkedPairs.add(pairKey);

      const part = partsByCode.get(pallet.partCode);
      if (
        part?.allowedDestinations &&
        part.allowedDestinations.length > 0 &&
        !part.allowedDestinations.includes(pallet.destinationId)
      ) {
        const err = new DestinationNotAllowedError(pallet.partCode, pallet.destinationId);
        issues.push({ code: err.code, message: err.message, trailerId: trailer.id });
      }
    }

    return {
      valid: issues.length === 0,
      occupancy,
      destinationIds,
      issues,
    };
  },

  assertTrailerValid(
    trailer: Trailer,
    trailerType: TrailerType,
    partsByCode: Map<string, PartNumber>,
  ): void {
    const occupancy = OccupancyCalculator.calculateTrailerOccupancy(
      trailer,
      partsByCode,
      trailerType,
    );
    if (!trailer.looseLoad && occupancy > 1 + OCCUPANCY_EPSILON) {
      throw new OverCapacityError(trailer.id, occupancy);
    }

    const destinationIds = this.collectTrailerDestinationIds(trailer);
    if (destinationIds.length > trailerType.maxDestinations) {
      throw new TooManyDestinationsError(
        trailer.id,
        destinationIds.length,
        trailerType.maxDestinations,
      );
    }

    for (const pallet of trailer.pallets) {
      const part = partsByCode.get(pallet.partCode);
      if (
        part?.allowedDestinations &&
        part.allowedDestinations.length > 0 &&
        !part.allowedDestinations.includes(pallet.destinationId)
      ) {
        throw new DestinationNotAllowedError(pallet.partCode, pallet.destinationId);
      }
    }
  },

  validateLoadPlan(
    plan: LoadPlan,
    trailerTypesById: Map<string, TrailerType>,
    partsByCode: Map<string, PartNumber>,
  ): PlanValidationResult {
    const trailerResults: Record<string, TrailerValidationResult> = {};
    const issues: ValidationIssue[] = [];

    for (const trailer of plan.trailers) {
      const trailerType = trailerTypesById.get(trailer.typeId);
      if (!trailerType) {
        const msg = `Tipo de trailer desconocido "${trailer.typeId}" en "${trailer.id}".`;
        const issue: ValidationIssue = {
          code: 'UNKNOWN_TRAILER_TYPE',
          message: msg,
          trailerId: trailer.id,
        };
        issues.push(issue);
        trailerResults[trailer.id] = {
          valid: false,
          occupancy: 0,
          destinationIds: this.collectTrailerDestinationIds(trailer),
          issues: [issue],
        };
        continue;
      }

      const result = this.validateTrailer(trailer, trailerType, partsByCode);
      trailerResults[trailer.id] = result;
      issues.push(...result.issues);
    }

    return {
      valid: issues.length === 0,
      trailerResults,
      issues,
    };
  },

  assertLoadPlanValid(
    plan: LoadPlan,
    trailerTypesById: Map<string, TrailerType>,
    partsByCode: Map<string, PartNumber>,
  ): void {
    for (const trailer of plan.trailers) {
      const trailerType = trailerTypesById.get(trailer.typeId);
      if (!trailerType) {
        throw new DomainError(
          'UNKNOWN_TRAILER_TYPE',
          `Tipo de trailer desconocido "${trailer.typeId}" en "${trailer.id}".`,
        );
      }
      this.assertTrailerValid(trailer, trailerType, partsByCode);
    }
  },
};
