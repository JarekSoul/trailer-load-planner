// @vitest-environment node
/**
 * Archivos dorados (fase 0 del plan de orden).
 * Congela la salida de PL, CI, BOL, Etiquetas y ASN de envíos reales para poder reestructurar
 * sin cambiar lo que se genera. Los datos reales NO están en el repo: viven en tests/golden-private/
 * (ignorada por Git) y la prueba se salta sola si esa carpeta no existe.
 *
 *   TLP_PRIVATE_FIXTURES=1 npx vitest run tests/golden            → compara con lo guardado
 *   TLP_PRIVATE_FIXTURES=1 TLP_UPDATE_GOLDEN=1 npx vitest run tests/golden → vuelve a guardar
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import { parseGmCodeListFile } from '@infrastructure/edi/GmCodeListAdapter';
import { parseGmLabelSpecs } from '@infrastructure/edi/GmLabelSpecs';
import { buildPackingLists, fillPackingListTemplate } from '@infrastructure/docs/PackingListGenerator';
import { fillTaggedTemplate } from '@infrastructure/docs/TaggedTemplateFiller';
import { fillCsvTemplate } from '@infrastructure/docs/CsvTemplateFiller';
import { buildAsn } from '@infrastructure/edi/AsnBuilder';
import { DEFAULT_ASN_DESTINATIONS } from '@infrastructure/edi/AsnDestinations';

const PRIV = resolve(__dirname, '../golden-private');
const FIX = resolve(__dirname, '../fixtures');
const UPDATE = !!process.env.TLP_UPDATE_GOLDEN;
const hasData = existsSync(resolve(PRIV, 'cases.json'));

interface Case {
  name: string;
  plan: string;
  invoiceNo: string;
  destination: string;
  templates: { pl: string; ci: string; bol: string; labels: string };
  shipTime: string;
  trailerInfo: { trailerNo?: string; plateNo?: string; sealNo?: string };
}

const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const fx = (n: string) => readFileSync(resolve(FIX, n));

const text = (v: unknown): string => String(v ?? '').trim();

/** Lee el plan del día real (hoja 1, filas con No. de envío) como filas del plan. */
async function readPlanRows(file: string): Promise<GmDailyPlanRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(resolve(PRIV, 'inputs', file));
  const ws = wb.worksheets[0]!;
  const rows: GmDailyPlanRow[] = [];
  ws.eachRow((r, n) => {
    if (n < 3) return;
    const v = (c: number) => {
      const x = r.getCell(c).value as unknown;
      return x && typeof x === 'object' && 'result' in (x as object) ? (x as { result: unknown }).result : x;
    };
    const sn = Number(v(1));
    const invoiceNo = text(v(11));
    const pieces = Number(v(7));
    if (!sn || !invoiceNo || !(pieces > 0)) return;
    const d = v(8);
    rows.push({
      sn,
      customer: text(v(2)) === 'GM LLC' ? 'GM LLC' : 'GMM',
      easCustomerCode: text(v(3)) === 'PT000117' ? 'PT000117' : 'PT000118',
      easCode: text(v(4)),
      partCode: text(v(5)),
      lizhongCode: text(v(6)),
      pieces,
      deliveryDate: d instanceof Date ? d.toISOString().slice(0, 10) : text(d),
      trailerQty: Number(v(9)) || '',
      gmDestination: text(v(10)),
      invoiceNo,
      truckGroupKey: '',
    });
  });
  return rows;
}

/** xlsx → objeto estable (valores, fórmulas y resultados por celda) para comparar. */
async function snapshotXlsx(bytes: Uint8Array | Buffer): Promise<unknown> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const out: Record<string, unknown> = {};
  for (const ws of wb.worksheets) {
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const val = cell.value as unknown;
        let norm: unknown = val;
        if (val instanceof Date) norm = `date:${val.toISOString()}`;
        else if (val && typeof val === 'object') {
          const o = val as { formula?: string; sharedFormula?: string; result?: unknown; richText?: Array<{ text: string }> };
          if (o.richText) norm = o.richText.map((t) => t.text).join('');
          else if (o.formula !== undefined || o.sharedFormula !== undefined) norm = { f: o.formula ?? o.sharedFormula, r: o.result ?? null };
        }
        out[`${ws.name}!${cell.address}`] = norm;
      });
    });
  }
  return out;
}

async function generate(c: Case) {
  const codes = fx('Lista_de_codigos_2026-12-07.xlsx');
  const gmCodes = parseGmCodeListFile('Lista_de_codigos_2026-12-07.xlsx', ab(codes));
  const labelSpecs = parseGmLabelSpecs(ab(codes));
  const rows = await readPlanRows(c.plan);
  const docs = buildPackingLists({ rows, gmCodes, destination: c.destination });
  const doc = docs.find((d) => d.invoiceNo === c.invoiceNo);
  if (!doc) throw new Error(`No hay envío ${c.invoiceNo} en ${c.plan}`);
  const shipDate = new Date(2026, 11, 8, 12);
  const generatedAt = new Date(2026, 11, 8, 9);
  const opts = { shipDate, shipTime: c.shipTime, labelSpecs, trailerInfo: c.trailerInfo };

  const pl = await fillPackingListTemplate(fx(c.templates.pl), doc, generatedAt);
  const ci = await fillTaggedTemplate(fx(c.templates.ci), doc, generatedAt, opts);
  const bol = await fillTaggedTemplate(fx(c.templates.bol), doc, generatedAt, opts);
  const labels = fillCsvTemplate(fx(c.templates.labels), doc, generatedAt, opts);
  const asn = buildAsn({
    doc,
    planDate: '2026-12-08',
    shipTime: '10:30',
    destinations: DEFAULT_ASN_DESTINATIONS,
    entries830: [],
    labelSpecs,
    trailerInfo: c.trailerInfo,
    log: {},
  } as unknown as Parameters<typeof buildAsn>[0]);

  return {
    doc,
    pl: await snapshotXlsx(pl.bytes),
    ci: { unknownTags: ci.unknownTags, missing: ci.missing, cells: await snapshotXlsx(ci.bytes) },
    bol: { unknownTags: bol.unknownTags, missing: bol.missing, cells: await snapshotXlsx(bol.bytes) },
    labels: { unknownTags: labels.unknownTags, missing: labels.missing, csv: new TextDecoder().decode(labels.bytes) },
    asn: { format: asn.format, csv: asn.csv, missing: asn.missing },
  };
}

const cases: Case[] = hasData ? JSON.parse(readFileSync(resolve(PRIV, 'cases.json'), 'utf8')) : [];

describe.skipIf(!hasData)('archivos dorados (envíos reales, solo en esta PC)', () => {
  for (const c of cases) {
    it(c.name, async () => {
      const got = JSON.parse(JSON.stringify(await generate(c)));
      const file = resolve(PRIV, 'expected', `${c.name}.json`);
      if (UPDATE || !existsSync(file)) {
        mkdirSync(resolve(PRIV, 'expected'), { recursive: true });
        writeFileSync(file, JSON.stringify(got, null, 2), 'utf8');
        if (!UPDATE) console.warn(`[golden] guardado por primera vez: ${c.name}`);
        return;
      }
      expect(got).toEqual(JSON.parse(readFileSync(file, 'utf8')));
    });
  }
});
