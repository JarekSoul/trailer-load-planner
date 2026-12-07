import type { LoadPlan, PartNumber, TrailerType } from '@domain/entities';
import { LoadValidator } from '@domain/index';
import type { PlanExporter } from '../ports';

export class ExportPlanUseCase {
  constructor(private readonly exporter: PlanExporter) {}

  async execute(params: {
    plan: LoadPlan;
    trailerTypesById?: Map<string, TrailerType>;
    partsByCode?: Map<string, PartNumber>;
    allowInvalidDraft?: boolean;
  }): Promise<Blob> {
    const { plan, trailerTypesById, partsByCode, allowInvalidDraft = false } = params;

    if (!allowInvalidDraft && trailerTypesById && partsByCode) {
      LoadValidator.assertLoadPlanValid(plan, trailerTypesById, partsByCode);
    }

    return this.exporter.export(plan);
  }
}
