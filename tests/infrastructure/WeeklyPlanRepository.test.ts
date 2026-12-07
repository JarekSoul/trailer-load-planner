import { beforeEach, describe, expect, test } from 'vitest';
import type { EdiOrder } from '@infrastructure/edi/EdiCsvAdapter';
import type { GmDailyPlanRow } from '@infrastructure/edi/GmDailyPlanExporter';
import {
  emptyPlan,
  routeDayStatus,
  weekDemandItems,
  type WeeklyLine,
  type WeeklyPlan,
  type WeeklyTruck,
} from '@infrastructure/weekly/WeeklyPlanModel';
import { loadWeeklyPlan, saveWeeklyPlan } from '@infrastructure/weekly/WeeklyPlanRepository';
import { changedSinceDownload, downloadedDays, ordersSignature, rowsToOrders } from '@infrastructure/weekly/WeeklyDownloads';

const DAYS = ['20261130', '20261201', '20261202', '20261203', '20261204', '20261205'];
const MON = '20261130';
const WED = '20261202';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296'; // 25 piezas por tarima, 56 por camión

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}
function line(partCode: string, gmDestination: string, pieces: number, pallets: number): WeeklyLine {
  return { id: `l-${partCode}-${pieces}`, partCode, gmDestination, pieces, pallets, pinned: false, extra: false };
}
function truck(id: string, day: string, routeKey: string, lines: WeeklyLine[]): WeeklyTruck {
  return { id, day, routeKey, trailerTypeId: '53', lines };
}
function row(partCode: string, gmDestination: string, pieces: number): GmDailyPlanRow {
  return { partCode, gmDestination, pieces } as GmDailyPlanRow;
}
const plan56 = (): WeeklyPlan => ({
  ...emptyPlan('2026-11-30', DAYS),
  trucks: [truck('t1', WED, SLP_ROUTE, [line(SLP_PART, SLP, 1400, 56)])],
});

beforeEach(() => window.localStorage.clear());

describe('WeeklyPlanRepository', () => {
  test('guardar y cargar ida y vuelta (key tlp.weeklyPlan.<weekKey>)', () => {
    const p = plan56();
    saveWeeklyPlan(p);
    expect(window.localStorage.getItem('tlp.weeklyPlan.2026-11-30')).not.toBeNull();
    expect(loadWeeklyPlan('2026-11-30')).toEqual(p);
    expect(loadWeeklyPlan('2026-12-07')).toBeNull();
  });

  test('JSON corrupto o version 0 regresan null', () => {
    window.localStorage.setItem('tlp.weeklyPlan.2026-11-30', '{not json');
    expect(loadWeeklyPlan('2026-11-30')).toBeNull();
    window.localStorage.setItem('tlp.weeklyPlan.2026-11-30', JSON.stringify({ ...plan56(), version: 0 }));
    expect(loadWeeklyPlan('2026-11-30')).toBeNull();
    window.localStorage.setItem('tlp.weeklyPlan.2026-11-30', 'null');
    expect(loadWeeklyPlan('2026-11-30')).toBeNull();
  });
});

describe('WeeklyDownloads (Ronda 4c: descargar es informativo)', () => {
  test('rowsToOrders conserva el mapeo de DailyPlanPage', () => {
    expect(rowsToOrders([row(SLP_PART, SLP, 1000)])).toEqual([
      { partCode: SLP_PART, destinationId: SLP, destinationName: SLP, pieces: 1000 },
    ]);
  });

  test('downloadedDays: solo planes descargados con filas, con hora y número de descargas', () => {
    window.localStorage.setItem(
      'tlp_gm_plan_history_v1',
      JSON.stringify({
        '2026-11-30': { rows: [row(SLP_PART, SLP, 1000)], downloads: 2, downloadedAt: '2026-11-30T15:04:00.000Z' },
        '2026-12-01': { rows: [row(SLP_PART, SLP, 500)], downloads: 0 },
        '2026-12-02': { rows: [], downloads: 2 },
      }),
    );
    const d = downloadedDays(DAYS);
    expect([...d.keys()]).toEqual([MON]);
    expect(d.get(MON)).toEqual({
      downloadedAt: '2026-11-30T15:04:00.000Z',
      downloads: 2,
      orders: rowsToOrders([row(SLP_PART, SLP, 1000)]),
    });
  });

  test('changedSinceDownload: mismas piezas por parte + destino (aunque vengan en varias filas) → sin cambio', () => {
    const downloaded = { orders: rowsToOrders([row(SLP_PART, SLP, 600), row(SLP_PART, SLP, 400)]) };
    expect(changedSinceDownload(downloaded, [o(SLP_PART, SLP, 1000)])).toBe(false);
    // El nombre del destino del tablero/EDI se resuelve al mismo código GM.
    expect(changedSinceDownload(downloaded, [o(SLP_PART, 'GM SAN LUIS POTOSI', 1000)])).toBe(
      ordersSignature([o(SLP_PART, 'GM SAN LUIS POTOSI', 1000)]) !== ordersSignature([o(SLP_PART, SLP, 1000)]),
    );
  });

  test('changedSinceDownload: otras piezas, otra parte o día vacío → cambió', () => {
    const downloaded = { orders: rowsToOrders([row(SLP_PART, SLP, 1000)]) };
    expect(changedSinceDownload(downloaded, [o(SLP_PART, SLP, 750)])).toBe(true);
    expect(changedSinceDownload(downloaded, [o(SLP_PART, SLP, 1000), o('26456297', SLP, 25)])).toBe(true);
    expect(changedSinceDownload(downloaded, [])).toBe(true);
  });

  test('demanda reducida a 30 tarimas con 56 acomodadas → surplus de 26 tarimas en piezas, líneas intactas', () => {
    const items = weekDemandItems({ [WED]: [o(SLP_PART, SLP, 750)] });
    const p = plan56();
    const st = routeDayStatus(p, items, WED, SLP_ROUTE);
    expect(st.surplusPieces).toBe(26 * 25);
    expect(st.pendingPallets).toBe(0);
    expect(p.trucks[0]!.lines).toEqual([line(SLP_PART, SLP, 1400, 56)]);
  });
});
