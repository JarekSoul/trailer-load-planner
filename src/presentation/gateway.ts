/**
 * Puerta única de la presentación hacia infrastructure.
 * Re-exporta (sin cambiar nada) lo que la UI usa; cada símbolo sale del mismo módulo de siempre.
 */

export { loadAsnLog, logAsn } from '@infrastructure/edi/AsnBuilder';
export { loadAsnDestinations, saveAsnDestinations } from '@infrastructure/edi/AsnDestinations';
export { captureCumFromDeljit, loadDelfor830, saveDelfor830, setCumManual } from '@infrastructure/edi/Delfor830';
export { type AuditActionType, type AuditLogEntry, type AutoBackupMeta, type AutoBackupResult, type AutoBackupStatus, CHANGE_ORIGIN_LABELS, type ChangeInput, type ChangeOrigin, type CounterSource, type DownloadedDay, GM_PREFIXES, type GmInvoiceCounters, PLAN_STATE_KEY, PLAN_STATE_VERSION, type ParseFileInput, type SavedGmPlan, type StorageWriteError, type TlpBackup, WEEKLY_UI_KEY, WEEKLY_UI_VERSION, appendAuditLog, backupFileName, buildBackup, buildGmDailyPlanRows, buildSampleTemplateWorkbookBlob, changedSinceDownload, chooseBackupFolder, container, createDebouncedWriter, csvTemplateHasTags, downloadedDays, exportGmDailyPlanWorkbookBlob, exportGmDailySummaryWorkbookBlob, fillCsvTemplate, fillPackingListTemplate, fillTaggedTemplate, formatInvoiceNumber, getEndCounters, getPreviousSavedGmPlan, getSavedGmPlan, getSnapshot, getStorageErrors, isAutoBackupSupported, isHydrating, loadAuditLog, loadAutoBackupMeta, loadGmCodeList, loadGmLabelSpecs, loadGmPlanHistory, loadGmPlanTemplate, loadPackagingExceptions, loadTrailerInfo, loadXlsx, loadWeeklyPlan, loadWeeklyPlanFor, originOf, parseBackupText, parseEdiFiles, parseGmCodeListFile, parseGmLabelSpecs, readDocDestinationNames, readVersioned, recordChange, removePackagingException, registerRehydrator, resolveStartCounters, restoreBackup, restoreSnapshot, rowsToOrders, runMonthlyBackup, saveDownloadedGmPlan, saveGmCodeList, saveGmLabelSpecs, saveGmPlanTemplate, savePackagingException, saveTrailerInfo, saveWeeklyPlan, setManualStartCounters, storageUsage, subscribeStorageErrors, takeSnapshot, templateHasTags, weeklyDayToOrders, weeklyDayTrucks, writeGmDailyPlanRowsToBlob, writeVersioned, ymdToIso } from '@infrastructure/index';
export { loadAsnTime, saveAsnTime } from '@infrastructure/storage/AsnTimesRepository';
export { type CheckKey, getDocChecks, setDocCheck } from '@infrastructure/storage/DocChecksRepository';
export { type DocDestination, addDocDestination, loadDocDestinations, removeDocDestination } from '@infrastructure/storage/DocDestinationRepository';
export { type DestDocDownloads, docProgress, getDocDownloads, markDocDownloaded } from '@infrastructure/storage/DocDownloadsRepository';
export { DOC_TEMPLATE_LABELS, DOC_TEMPLATE_TYPES, type DocTemplateType, clearAllDocTemplatesForDest, clearDocTemplate, getDocTemplateName, hasDocTemplate, loadDocTemplate, saveDocTemplate } from '@infrastructure/storage/DocTemplateRepository';
export { loadLabelShipTime, saveLabelShipTime } from '@infrastructure/storage/LabelShipTimeRepository';
