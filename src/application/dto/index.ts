import type {
  Destination,
  FillRule,
  LoadPlan,
  Pallet,
  PartNumber,
  Trailer,
  TrailerType,
} from '@domain/entities';
import type { PlanValidationResult, TrailerValidationResult } from '@domain/services';

export interface PalletDisplayDTO {
  pallet: Pallet;
  partDescription: string;
  color: string;
  destinationName: string;
  lengthIn: number;
  widthIn: number;
  isIncomplete: boolean;
  piecesPerFullPallet: number;
  stackable: boolean;
  occupancyPercent: number;
}

export interface TrailerSummaryDTO {
  trailer: Trailer;
  trailerType: TrailerType;
  validation: TrailerValidationResult;
  occupancyPercent: number;
  equivalentPositions: number;
  referencePositionsTotal: number;
  pallets: PalletDisplayDTO[];
  destinationZones: {
    destinationId: string;
    destinationName: string;
    unloadOrder?: number;
    palletCount: number;
    piecesTotal: number;
    occupancyPercent: number;
  }[];
}

export interface PreviewAdditionResultDTO {
  palletsNeeded: number;
  piecesPerPallet: number;
  addedOccupancy: number;
  addedOccupancyPercent: number;
  projectedOccupancy: number;
  projectedOccupancyPercent: number;
  wouldOverfill: boolean;
  wouldExceedDestinations: boolean;
  previewPallets: {
    pieces: number;
    isIncomplete: boolean;
    occupancy: number;
    lengthIn: number;
    widthIn: number;
  }[];
}

export interface RemainingForPartDTO {
  additionalPallets: number;
  additionalPieces: number;
  remainingPercent: number;
}

export interface AutoPlanSummaryDTO {
  plan: LoadPlan;
  validation: PlanValidationResult;
  extraTrucksNeeded: number;
}

export interface FillRuleComputedDTO {
  part: PartNumber;
  piecesPerPallet: number;
  visualLengthIn: number;
  visualWidthIn: number;
  occupancyPerPalletPercent: number;
}

export interface ExcelColumnMapping {
  catalog: {
    partCode: string;
    description: string;
    palletsPerTrailer: string;
    piecesPerTrailer: string;
    stackable: string;
    lengthIn: string;
    widthIn: string;
  };
  destinations: {
    id: string;
    name: string;
    unloadOrder: string;
  };
  trailerTypes: {
    id: string;
    name: string;
    lengthIn: string;
    widthIn: string;
    palletsWide: string;
    maxDestinations: string;
  };
  orders: {
    date: string;
    partCode: string;
    pieces: string;
    destinationId: string;
  };
}

export interface ExcelRowError {
  sheet: string;
  row: number;
  message: string;
}

export interface ExcelImportPreview {
  parts: PartNumber[];
  destinations: Destination[];
  trailerTypes: TrailerType[];
  orders: { date: string; partCode: string; pieces: number; destinationId: string }[];
  errors: ExcelRowError[];
}

export interface ConfigureFillRuleInput {
  code: string;
  description: string;
  color: string;
  fillRule: FillRule;
  allowedDestinations?: string[];
}
