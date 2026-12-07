import {
  AddDestinationUseCase,
  AddPartToTrailerUseCase,
  AutoPlanLoadsUseCase,
  ComputeFillRuleMetricsUseCase,
  ConfigureFillRuleUseCase,
  ConfirmPlanUseCase,
  ExportPlanUseCase,
  FirstFitDecreasingPlanner,
  ImportFromExcelUseCase,
  InspectTrailerUseCase,
  LockPalletUseCase,
  MovePalletUseCase,
  PreviewPartAdditionUseCase,
  RemovePalletOrGroupUseCase,
  ReplanKeepingLocksUseCase,
  SaveTrailerTypeUseCase,
} from '@application/use-cases';
import { ExcelPlanExporter } from '../excel/ExcelPlanExporter';
import { ExcelWorkbookAdapter } from '../excel/ExcelWorkbookAdapter';
import { LocalStorageCatalogRepository } from '../storage/LocalStorageCatalogRepository';
import { LocalStorageDestinationRepository } from '../storage/LocalStorageDestinationRepository';
import { LocalStoragePlanRepository } from '../storage/LocalStoragePlanRepository';
import { LocalStorageTrailerTypeRepository } from '../storage/LocalStorageTrailerTypeRepository';

export function createContainer() {
  const catalogRepo = new LocalStorageCatalogRepository();
  const destinationRepo = new LocalStorageDestinationRepository();
  const trailerTypeRepo = new LocalStorageTrailerTypeRepository();
  const planRepo = new LocalStoragePlanRepository();

  const excelReader = new ExcelWorkbookAdapter();
  const planExporter = new ExcelPlanExporter(() => destinationRepo.getAll());
  const plannerStrategy = new FirstFitDecreasingPlanner();

  return {
    repositories: {
      catalogRepo,
      destinationRepo,
      trailerTypeRepo,
      planRepo,
    },
    useCases: {
      addPartToTrailer: new AddPartToTrailerUseCase(),
      removePalletOrGroup: new RemovePalletOrGroupUseCase(),
      previewPartAddition: new PreviewPartAdditionUseCase(),
      inspectTrailer: new InspectTrailerUseCase(),
      configureFillRule: new ConfigureFillRuleUseCase(catalogRepo),
      computeFillRuleMetrics: new ComputeFillRuleMetricsUseCase(),
      saveTrailerType: new SaveTrailerTypeUseCase(trailerTypeRepo),
      addDestination: new AddDestinationUseCase(destinationRepo),
      autoPlanLoads: new AutoPlanLoadsUseCase(plannerStrategy, planRepo),
      confirmPlan: new ConfirmPlanUseCase(planRepo),
      movePallet: new MovePalletUseCase(),
      lockPallet: new LockPalletUseCase(),
      replanKeepingLocks: new ReplanKeepingLocksUseCase(plannerStrategy),
      importFromExcel: new ImportFromExcelUseCase(
        excelReader,
        catalogRepo,
        destinationRepo,
        trailerTypeRepo,
      ),
      exportPlan: new ExportPlanUseCase(planExporter),
    },
  };
}

export const container = createContainer();
