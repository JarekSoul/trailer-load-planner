/**
 * AsnBuilder
 * Arma el ASN (DESADV, CSV "MGOCSVFLAT") de un trailer (No. de envío) con 33 columnas y un
 * renglón por parte. Cada dato sale de donde lo trae GM:
 *   - pesos, tarimas, piezas  → plan del día + lista de códigos (misma base del PL)
 *   - PO, tipo de paquete, dock, modelo, acumulado → EDI 830 (el PO de Etiquetas solo si falta)
 *   - planta, SCAC, Carrier's Ref, UOM → tabla de destinos del ASN
 *   - No. de caja y sello → datos del trailer capturados en Documentación
 *
 * Acumulado enviado = Actual_CUM_QTY del 830 + piezas de los ASN ya generados con fecha
 * posterior a esa fecha + las de este envío.
 */

import type { PackingListDoc } from '../docs/PackingListGenerator';
import { makeTagValues } from '../docs/TaggedTemplateFiller';
import type { TrailerInfo } from '../storage/TrailerInfoRepository';
import { findAsnDestination, missingAsnConfig, type AsnDestConfig } from './AsnDestinations';
import { find830, type Delfor830Entry } from './Delfor830';
import { findGmLabelSpec, type GmLabelSpec } from './GmLabelSpecs';
import { resolveGmDestination } from './GmCodeListAdapter';
import { safeGetItem, safeSetItem } from '../storage/WorkStatePersistence';

export const ASN_CONTROL_LINE = 'DESADV,MGOCSVFLAT,1,ZZ:BFT,ZZ:99W';

/** Encabezados exactos del ASN de GM (incluye sus errores de dedo: "Issuel", "Quanity"). */
export const ASN_HEADERS = [
  'Shipment ID',
  'Message Function',
  'Issue Date Time',
  'Despatch Date Time',
  'Arrival Date Time',
  'Gross Weight - UOM',
  'Net Weight - UOM',
  'Shipped Quantity',
  "Carrier's Ref No",
  'Master Bill of Lading Number',
  'Material Issuel Code',
  'Ship to Plant Code',
  'Supplier DUNS No',
  'Ordered_by Plant Code',
  'ship from',
  'Receiving Dock Code',
  'Transportation Stage Qualifier',
  'Transportation Method',
  'SCAC Code',
  'Equipment Desc_Code - Number',
  'Seal Number',
  'Packaging Level Code',
  'Type of Package',
  'Number of Package',
  'Part No',
  'Model Year',
  'Purchase Order No',
  'Cumulative Quantity Shipped',
  'Despatch Quanity',
  'UOM',
  'Barcoded Serial No',
  'Despatch Quantity - UOM',
  'Heat Code',
] as const;

/** Formato viejo de Burton (GMCSVFLAT): 28 columnas, pesos sin unidad y sin sello. */
export const ASN_CONTROL_LINE_BURTON = 'DESADV,GMCSVFLAT,1,ZZ:PAF,ZZ:99W';
export const ASN_HEADERS_BURTON = [
  'ShipmentID',
  'Despatch_Date_Time',
  'Arrival_Date_Time',
  'Consignment_Measurement_Gross_Weight',
  'Consignment_Measurement_Net_Weight',
  'UOM_of_Weight',
  'Consignment_Measurement_Lading_QTY',
  'Carrier_Reference_Number',
  'Material_Issuer_Code',
  'Ship_to_Location_Identification',
  'Supplier_DUNS_Nbr',
  'Order_By_Plant_Code',
  'Order_By_PlantName',
  'Dock_Code',
  'Carrier_Code',
  'Transportation_Method',
  'Equipment_Desc_Code',
  'EquipmentNumber',
  'Type_Of_Package',
  'Carrier_Reference_Qualifier',
  'Carrier_Referenct_Number',
  'Packing_Level_Coded',
  'Number_Of_Packages',
  'Part_Number',
  'Purchase_Order_Number',
  'Cumulative_Quantity_Shipped',
  'Despacth_Quantity',
  'UOM_Item',
] as const;

export const ASN_CONSTANTS = {
  messageFunction: '9',
  materialIssuer: '88835',
  supplierDuns: '951586153',
  stageQualifier: '12',
  method: 'M',
  packagingLevel: '4',
  modelYear: '6',
} as const;

// ─── Bitácora de ASN generados (para el acumulado) ────────────────────────────

export interface AsnLogEntry {
  invoiceNo: string;
  /** Fecha del plan (yyyy-mm-dd) */
  date: string;
  pieces: number;
}
/** gmCode → parte → envíos ya generados */
type AsnLog = Record<string, Record<string, AsnLogEntry[]>>;

const LOG_KEY = 'tlp_asn_log_v1';

export function loadAsnLog(): AsnLog {
  try {
    const raw = safeGetItem(LOG_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as AsnLog) : {};
  } catch {
    return {};
  }
}

/** Anota (o actualiza) un envío generado. Idempotente por No. de envío. */
export function recordAsn(gmCode: string, partCode: string, entry: AsnLogEntry): void {
  try {
    const log = loadAsnLog();
    const list = ((log[gmCode] ??= {})[partCode] ??= []);
    const i = list.findIndex((e) => e.invoiceNo === entry.invoiceNo);
    if (i >= 0) list[i] = entry;
    else list.push(entry);
    safeSetItem(LOG_KEY, JSON.stringify(log));
  } catch {
    /* sin almacenamiento: el acumulado de la siguiente vez no verá este envío */
  }
}

// ─── Construcción ──────────────────────────────────────────────────────────────

export interface BuildAsnInput {
  doc: PackingListDoc;
  /** Fecha del plan yyyy-mm-dd */
  planDate: string;
  /** Hora del embarque "HH:MM" (la misma de los documentos) */
  shipTime?: string;
  destinations: AsnDestConfig[];
  entries830: Delfor830Entry[];
  labelSpecs: GmLabelSpec[];
  trailerInfo: TrailerInfo;
  log: AsnLog;
}

export interface AsnResult {
  invoiceNo: string;
  headers: readonly string[];
  /** Formato del archivo */
  format: 'mgo' | 'burton';
  rows: string[][];
  csv: string;
  /** Datos que faltan o no se pudieron resolver (el ASN sale igual, con esos campos vacíos) */
  missing: string[];
}

/** Mismo peso que el CI (sin redondear a entero): 17000 en el CI → 17000-KG en el ASN. */
const KG = (n: number | null) => (n === null ? '' : `${Math.round(n * 100) / 100}-KG`);

/** Equipo del ASN: siempre TE-<No. de caja> (sin duplicar el prefijo si ya lo trae). */
export function teEquipment(trailerNo?: string): string {
  const n = (trailerNo ?? '').trim().replace(/^TE[-\s]*/i, '');
  return n ? `TE-${n}` : '';
}

export function asnStamp(planDate: string, shipTime?: string): string {
  const ymd = planDate.replace(/\D/g, '').slice(0, 8);
  const hhmm = (shipTime ?? '').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
  return `${ymd}-${shipTime ? hhmm : '0000'}`;
}

export function buildAsn(input: BuildAsnInput): AsnResult {
  const { doc, planDate, shipTime, destinations, entries830, labelSpecs, trailerInfo, log } = input;
  const missing = new Set<string>();
  const stamp = asnStamp(planDate, shipTime);
  if (!shipTime) missing.add('hora del embarque (salió 0000)');
  if (!trailerInfo.trailerNo?.trim()) missing.add('No. de caja');
  if (!trailerInfo.sealNo?.trim()) missing.add('No. de sello');

  // Tarimas y piezas con la misma regla que el CI/PL/Etiquetas, para que el ASN diga lo mismo
  const tags = makeTagValues(doc, new Date(), { labelSpecs });
  const rows: string[][] = [];
  const running = new Map<string, number>(); // piezas ya enviadas en renglones anteriores de este mismo envío
  let format = 'mgo' as 'mgo' | 'burton';
  doc.lines.forEach((l, idx) => {
    const pallets = tags.palletsOf(l);
    const destName = l.gmDestination ?? doc.destinations[0] ?? '';
    const gm = resolveGmDestination(destName).gmCode;
    const cfg = findAsnDestination(destinations, destName);
    if (idx === 0 && cfg) format = cfg.format;
    for (const m of missingAsnConfig(cfg)) missing.add(`${gm}: ${m}`);
    const plants = cfg ? [cfg.plantCode, ...cfg.altPlants].filter(Boolean) : [];
    const e = find830(entries830, plants, l.partCode);
    if (!e) missing.add(`${l.partCode}: no está en el 830 de ${gm} (PO, tipo de paquete, dock y acumulado)`);
    // Burton trae dock "0" en el 830: es un relleno, no un dock real
    const dock830 = e && e.receivingDock && e.receivingDock !== '0' ? e.receivingDock : '';
    const dock = dock830 || cfg?.dock || '';
    if (!dock) missing.add(`${l.partCode}: sin Receiving Dock (ni en el 830 ni en la configuración de ${gm})`);
    const pkgType = e?.typeOfPackage || cfg?.typeOfPackage || '';
    if (!pkgType) missing.add(`${l.partCode}: sin tipo de paquete`);
    const spec = findGmLabelSpec(labelSpecs, l.partCode, destName);
    const po = e?.poNumber || spec?.poNumber || '';
    if (!po) missing.add(`${l.partCode}: sin PO`);
    if (pallets === null || l.grossKg === null || l.netKg === null) missing.add(`${l.partCode}: tarimas o pesos`);

    const prior = (log[gm]?.[l.partCode] ?? [])
      .filter((x) => x.invoiceNo !== doc.invoiceNo && x.date > (e?.cumDate ?? ''))
      .reduce((s, x) => s + x.pieces, 0);
    const runKey = `${gm}|${l.partCode}`;
    const before = running.get(runKey) ?? 0;
    running.set(runKey, before + l.pieces);
    const cumulative = e ? e.cumQty + prior + before + l.pieces : null;

    if (cfg?.format === 'burton') {
      rows.push([
        doc.invoiceNo,
        stamp,
        '',
        String(Math.round((l.grossKg ?? 0) * 100) / 100),
        String(Math.round((l.netKg ?? 0) * 100) / 100),
        'KGM',
        pallets === null ? '' : String(pallets),
        cfg.carrierRef,
        '17501',
        cfg.plantCode,
        ASN_CONSTANTS.supplierDuns,
        '',
        '',
        dock,
        cfg.scac,
        cfg.method,
        'TE',
        (trailerInfo.trailerNo ?? '').trim().replace(/^TE[-\s]*/i, ''),
        pkgType,
        '',
        '',
        '',
        pallets === null ? '' : String(pallets),
        l.partCode,
        po,
        cumulative === null ? '' : String(cumulative),
        String(l.pieces),
        cfg.uom,
      ]);
      return;
    }

    rows.push([
      doc.invoiceNo,
      ASN_CONSTANTS.messageFunction,
      stamp,
      stamp,
      '',
      KG(l.grossKg),
      KG(l.netKg),
      pallets === null ? '' : String(pallets),
      cfg?.carrierRef ?? '',
      doc.invoiceNo,
      ASN_CONSTANTS.materialIssuer,
      cfg?.plantCode ?? '',
      ASN_CONSTANTS.supplierDuns,
      '',
      '',
      dock,
      ASN_CONSTANTS.stageQualifier,
      cfg?.method || ASN_CONSTANTS.method,
      cfg?.scac ?? '',
      teEquipment(trailerInfo.trailerNo),
      trailerInfo.sealNo?.trim() ?? '',
      cfg ? cfg.packagingLevel : ASN_CONSTANTS.packagingLevel,
      pkgType,
      pallets === null ? '' : String(pallets),
      l.partCode,
      e?.modelYear || ASN_CONSTANTS.modelYear,
      po,
      cumulative === null ? '' : String(cumulative),
      String(l.pieces),
      cfg?.uom ?? '',
      '',
      '',
      '',
    ]);
  });

  const esc = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const headers = format === 'burton' ? ASN_HEADERS_BURTON : ASN_HEADERS;
  const control = format === 'burton' ? ASN_CONTROL_LINE_BURTON : ASN_CONTROL_LINE;
  const padTo = (cells: string[]) => cells.concat(Array(Math.max(0, headers.length - cells.length)).fill(''));
  const lines = [padTo(control.split(',')), [...headers], ...rows].map((r) => r.map(esc).join(','));
  return {
    invoiceNo: doc.invoiceNo,
    format,
    headers,
    rows,
    csv: lines.join('\r\n') + '\r\n',
    missing: Array.from(missing),
  };
}

/** Guarda en la bitácora las piezas de este ASN para el acumulado de los siguientes. */
export function logAsn(doc: PackingListDoc, planDate: string): void {
  for (const l of doc.lines) {
    const gm = resolveGmDestination(l.gmDestination ?? doc.destinations[0] ?? '').gmCode;
    recordAsn(gm, l.partCode, { invoiceNo: doc.invoiceNo, date: planDate, pieces: l.pieces });
  }
}

// ─── Alarma de discrepancias Etiquetas vs 830 ─────────────────────────────────

export interface AsnDiscrepancy {
  destination: string;
  partCode: string;
  field: 'PO' | 'STD';
  etiquetas: string;
  edi830: string;
}

export function compareSpecsWith830(
  specs: GmLabelSpec[],
  entries: Delfor830Entry[],
  destinations: AsnDestConfig[],
): AsnDiscrepancy[] {
  const out: AsnDiscrepancy[] = [];
  for (const s of specs) {
    const cfg = destinations.find((d) => d.gmCode === s.gmCode);
    if (!cfg) continue;
    const e = find830(entries, [cfg.plantCode, ...cfg.altPlants].filter(Boolean), s.partCode);
    if (!e) continue;
    if (s.poNumber && e.poNumber && s.poNumber !== e.poNumber)
      out.push({ destination: cfg.label, partCode: s.partCode, field: 'PO', etiquetas: s.poNumber, edi830: e.poNumber });
    if (s.packageStd !== undefined && e.packageStd !== undefined && s.packageStd !== e.packageStd)
      out.push({
        destination: cfg.label,
        partCode: s.partCode,
        field: 'STD',
        etiquetas: String(s.packageStd),
        edi830: String(e.packageStd),
      });
  }
  return out;
}

/** Documentos que deben estar descargados antes de poder bajar el ASN. */
export const ASN_REQUIRED_DOCS = ['etiquetas', 'pl', 'ci', 'bol'] as const;
