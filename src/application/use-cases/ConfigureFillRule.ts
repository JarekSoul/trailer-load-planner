import type { Destination, PartNumber, TrailerType } from '@domain/entities';
import { Dimensions, PalletCalculator } from '@domain/index';
import type { ConfigureFillRuleInput, FillRuleComputedDTO } from '../dto';
import type {
  CatalogRepository,
  DestinationRepository,
  TrailerTypeRepository,
} from '../ports';

export class ConfigureFillRuleUseCase {
  constructor(private readonly catalogRepo: CatalogRepository) {}

  async execute(input: ConfigureFillRuleInput): Promise<PartNumber> {
    // Valida la regla en el dominio puro antes de persistir
    PalletCalculator.piecesPerPallet(input.fillRule);
    if (input.fillRule.overrideDims) {
      Dimensions.create(
        input.fillRule.overrideDims.lengthIn,
        input.fillRule.overrideDims.widthIn,
      );
    }

    const part: PartNumber = {
      code: input.code.trim(),
      description: input.description.trim(),
      color: input.color,
      fillRule: { ...input.fillRule },
      allowedDestinations: input.allowedDestinations?.length
        ? [...input.allowedDestinations]
        : undefined,
    };

    await this.catalogRepo.save(part);
    return part;
  }
}

export class ComputeFillRuleMetricsUseCase {
  compute(part: PartNumber, trailerType: TrailerType): FillRuleComputedDTO {
    const piecesPerPallet = PalletCalculator.piecesPerPallet(part.fillRule);
    const dims = PalletCalculator.palletVisualDimensionsIn(part.fillRule, trailerType);
    const occ = PalletCalculator.palletOccupancy(part.fillRule, trailerType);

    return {
      part,
      piecesPerPallet,
      visualLengthIn: dims.lengthIn,
      visualWidthIn: dims.widthIn,
      occupancyPerPalletPercent: Math.round(occ * 1000) / 10,
    };
  }
}

export class SaveTrailerTypeUseCase {
  constructor(private readonly trailerTypeRepo: TrailerTypeRepository) {}

  async execute(trailerType: TrailerType): Promise<TrailerType> {
    Dimensions.create(trailerType.lengthIn, trailerType.widthIn);
    const normalized: TrailerType = {
      ...trailerType,
      palletsWide: Math.max(1, Math.floor(trailerType.palletsWide)),
      maxDestinations: Math.max(1, Math.floor(trailerType.maxDestinations)),
    };
    await this.trailerTypeRepo.save(normalized);
    return normalized;
  }
}

export class AddDestinationUseCase {
  constructor(private readonly destinationRepo: DestinationRepository) {}

  async execute(input: { name: string; unloadOrder?: number }): Promise<Destination> {
    const trimmed = input.name.trim();
    const id = trimmed
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const destination: Destination = {
      id: id || `dest-${Date.now()}`,
      name: trimmed,
      unloadOrder: input.unloadOrder,
    };

    await this.destinationRepo.save(destination);
    return destination;
  }
}
