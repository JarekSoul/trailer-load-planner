/**
 * Ronda 6 — EDI nuevo actualiza la demanda de HOY en adelante.
 *
 * Jarek (mié 2 dic): "ayer sí había demanda para hoy de Ramos pero hoy ya no hay demanda; ya subí
 * el EDI de hoy y sigue apareciendo que hay demanda de Ramos para hoy".
 *
 * Regla: al cargar un EDI el día D (fecha real del día en que se sube), la demanda de D en adelante
 * queda exactamente como dice el EDI nuevo (lo que ya no viene pasa a 0); los días anteriores a D se
 * conservan intactos como historial. Camiones, moves y tablero no se tocan (nada cambia solo).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as Infra from '@infrastructure/index';
import type { EdiDemandDiff, EdiOrder, EdiParseResult } from '@infrastructure/index';

const MON = '20261130';
const TUE = '20261201';
const WED = '20261202';
const THU = '20261203';
const RAMOS = 'GM RAMOS';
const SLP = 'GM SAN LUIS P';
const RAMOS_PART = '84512345';
const SLP_PART = '26456296';

const o = (part: string, dest: string, pieces: number): EdiOrder => ({
  partCode: part,
  destinationName: dest,
  destinationId: dest.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  pieces,
});

/** EDI A (bajado el martes): pide 200 de Ramos para el miércoles. */
const EDI_A: Record<string, EdiOrder[]> = {
  [MON]: [o(SLP_PART, SLP, 500)],
  [TUE]: [o(SLP_PART, SLP, 300), o(RAMOS_PART, RAMOS, 50)],
  [WED]: [o(RAMOS_PART, RAMOS, 200), o(SLP_PART, SLP, 1400)],
  [THU]: [o(RAMOS_PART, RAMOS, 100), o(SLP_PART, SLP, 700)],
};
/** EDI B (bajado el miércoles): ya no trae Ramos el miércoles; jueves cambia; trae el martes distinto. */
const EDI_B: Record<string, EdiOrder[]> = {
  [TUE]: [o(SLP_PART, SLP, 999)],
  [WED]: [o(SLP_PART, SLP, 1400)],
  [THU]: [o(RAMOS_PART, RAMOS, 50), o(SLP_PART, SLP, 700)],
};

const parsed = vi.hoisted(() => ({ result: null as null | EdiParseResult }));
vi.mock('@infrastructure/edi/EdiCsvAdapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@infrastructure/edi/EdiCsvAdapter')>();
  return { ...actual, parseEdiFiles: (...args: Parameters<typeof actual.parseEdiFiles>) => parsed.result ?? actual.parseEdiFiles(...args) };
});

/** Instancias de infraestructura cargadas en el test: sus escritores con retraso se vacían al terminar. */
const loadedInfra: (typeof Infra)[] = [];

async function loadApp() {
  const infra: typeof Infra = await import('@infrastructure/index');
  loadedInfra.push(infra);
  const { usePlanStore } = await import('@presentation/stores/usePlanStore');
  const { useWeeklyPlanStore } = await import('@presentation/stores/useWeeklyPlanStore');
  return { infra, usePlanStore, useWeeklyPlanStore };
}

type App = Awaited<ReturnType<typeof loadApp>>;

const apply = (app: App, today: string, demandByDate: Record<string, EdiOrder[]>) => {
  const iso = `${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6, 8)}`;
  const todays = demandByDate[today] ?? [];
  return app.usePlanStore.getState().applyEdi({
    todayIso: iso,
    dailyOrders: todays.map((x) => ({ date: iso, partCode: x.partCode, pieces: x.pieces, destinationId: x.destinationId })),
    todayOrders: todays,
    tomorrowOrders: [],
    originalTodayOrders: todays,
    upcomingDays: [],
    loadedFor: today,
    demandByDate,
    fileNames: [`edi-${today}.csv`],
    advancedPieces: 0,
  });
};

const pieces = (list: EdiOrder[] | undefined, part: string) =>
  (list ?? []).filter((x) => x.partCode === part).reduce((s, x) => s + x.pieces, 0);

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
  parsed.result = null;
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  // Escritores con retraso pendientes de este test: se vacían ahora para que no escriban sobre el
  // localStorage del test siguiente (causaba un fallo intermitente bajo carga).
  while (loadedInfra.length) loadedInfra.pop()!.flushAllWriters();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Ronda 6 — EDI nuevo actualiza de hoy en adelante', () => {
  it('escenario de Jarek: Ramos 200 → 0 el miércoles; días anteriores intactos; jueves cambia', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0)); // martes
    const app = await loadApp();
    apply(app, TUE, EDI_A);
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0)); // miércoles
    apply(app, WED, EDI_B);

    const d = app.usePlanStore.getState().ediDemandByDate;
    // Hoy y después: exactamente el EDI B
    expect(d[WED]).toEqual(EDI_B[WED]);
    expect(d[THU]).toEqual(EDI_B[THU]);
    expect(pieces(d[WED], RAMOS_PART)).toBe(0);
    expect(pieces(d[THU], RAMOS_PART)).toBe(50);
    // Días anteriores: el historial del EDI A, sin tocar (el martes de B se ignora)
    expect(d[MON]).toEqual(EDI_A[MON]);
    expect(d[TUE]).toEqual(EDI_A[TUE]);
  });

  it('la primera carga (sin EDI previo) toma también los días anteriores del archivo', async () => {
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0));
    const app = await loadApp();
    apply(app, WED, EDI_B);
    expect(app.usePlanStore.getState().ediDemandByDate).toEqual(EDI_B);
  });

  it('memoria de cambios: diff solo de hoy en adelante, partes que bajaron/quitaron por día y foto del EDI anterior', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0));
    const app = await loadApp();
    apply(app, TUE, EDI_A);
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0));
    const entry = apply(app, WED, EDI_B);

    expect(entry).toMatchObject({ origin: 'edi', action: 'EDI_UPLOADED', snapshotWhen: 'antes' });
    expect(entry.summary).toContain('de hoy en adelante');
    const diff = entry.diff as EdiDemandDiff;
    expect(diff.changes).toEqual([
      { day: WED, partCode: RAMOS_PART, destination: RAMOS, before: 200, after: 0 },
      { day: THU, partCode: RAMOS_PART, destination: RAMOS, before: 100, after: 50 },
    ]);
    expect(entry.details).toContain(`${RAMOS_PART} → ${RAMOS}: 200 → 0 pzs`);
    const snap = app.infra.getSnapshot(entry.snapshotId!)!;
    const prev = JSON.parse(snap.state[app.infra.PLAN_STATE_KEY]!);
    expect(prev.data.ediDemandByDate).toEqual(EDI_A);

    const notice = app.infra.ediForwardNotice(diff, WED);
    expect(notice).toContain('Se actualizó la demanda de HOY en adelante');
    expect(notice).toContain(`${RAMOS} ${RAMOS_PART} hoy: 200 pzs → 0`);
    expect(notice).toContain('03/12');
  });

  it('se conserva tras recargar', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0));
    const s1 = await loadApp();
    apply(s1, TUE, EDI_A);
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0));
    apply(s1, WED, EDI_B);
    s1.infra.flushAllWriters();

    vi.resetModules();
    const s2 = await loadApp();
    const d = s2.usePlanStore.getState().ediDemandByDate;
    expect(d[TUE]).toEqual(EDI_A[TUE]);
    expect(pieces(d[WED], RAMOS_PART)).toBe(0);
    expect(pieces(d[THU], RAMOS_PART)).toBe(50);
    expect(s2.usePlanStore.getState().ediLoadedFor).toBe(WED);
  });

  it('planeador: la demanda nueva se ve; lo acomodado sin demanda queda como sobra; camiones y moves intactos', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0));
    const app = await loadApp();
    apply(app, TUE, EDI_A);
    const w = () => app.useWeeklyPlanStore.getState();
    w().init(TUE);
    // Martes: un camión de Ramos para el miércoles (acomoda los 200) y adelanto del jueves al miércoles.
    w().setTruckCount(WED, 'RAMOS', 1);
    w().move(
      { kind: 'pending', day: THU, partCode: RAMOS_PART, gmDestination: 'GM', pallets: 5, pieces: 100 },
      { kind: 'pending', day: WED },
    );
    const before = structuredClone(w().plan);
    expect(before.trucks.filter((t) => t.day === WED && t.routeKey === 'RAMOS')).toHaveLength(1);
    expect(before.moves).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0));
    apply(app, WED, EDI_B);
    w().init(WED);

    // Nada cambió solo
    expect(w().plan.trucks).toEqual(before.trucks);
    expect(w().plan.moves).toEqual(before.moves);
    const { routeDayStatus, effectiveDemand } = app.infra;
    // Miércoles Ramos: 0 del EDI B + lo adelantado del jueves topado a lo que el jueves ahora tiene (50)
    const wedRamos = routeDayStatus(w().plan, w().items, WED, 'RAMOS');
    expect(wedRamos.demandPieces).toBe(50);
    expect(wedRamos.surplusPieces).toBeGreaterThan(0); // lo acomodado que quedó sin demanda = sobra
    // Sin demanda fantasma: el jueves quedó en 0 (el move se llevó los 50 que hay, no 100)
    expect(effectiveDemand(w().items, w().plan.moves, THU).filter((i) => i.routeKey === 'RAMOS')).toEqual([]);
    // Martes (historial) conserva su demanda de Ramos del EDI A
    expect(routeDayStatus(w().plan, w().items, TUE, 'RAMOS').demandPieces).toBe(50);
  });
});

describe('Ronda 6 — modal EDI', () => {
  const resultFor = (today: string, demandByDate: Record<string, EdiOrder[]>): EdiParseResult => ({
    orders: demandByDate[today] ?? [],
    tomorrowOrders: [],
    nextDay: THU,
    nextDayIncludes: [THU],
    upcomingDays: [],
    weeklyOrders: [],
    weekEnd: '20261206',
    demandByDate,
    filesProcessed: 1,
    rowsFound: (demandByDate[today] ?? []).length,
    rowsSkipped: 0,
    unknownParts: [],
    errors: [],
  });

  it('un EDI sin pedidos para hoy sí se puede aplicar y avisa qué bajó de hoy en adelante', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0));
    const app = await loadApp();
    apply(app, TUE, EDI_A);
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0, 0));
    const { EdiImportModal } = await import('@presentation/components/shared/EdiImportModal');
    const { useCatalogStore } = await import('@presentation/stores/useCatalogStore');
    useCatalogStore.setState({ parts: [] });

    // EDI de hoy: el miércoles ya no trae nada (Ramos 200 → 0, y SLP tampoco)
    parsed.result = resultFor(WED, { [THU]: [o(RAMOS_PART, RAMOS, 50)] });
    const onApplied = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<EdiImportModal open onClose={vi.fn()} onApplied={onApplied} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['x'], 'edi.csv', { type: 'text/csv' }));
    const button = await screen.findByRole('button', { name: 'Aplicar al plan del día' });
    expect(button).toBeEnabled();
    await user.click(button);

    expect(onApplied).toHaveBeenCalledTimes(1);
    const msg = onApplied.mock.calls[0]![0] as string;
    expect(msg).toContain('Se actualizó la demanda de HOY en adelante');
    expect(msg).toContain(`${RAMOS} ${RAMOS_PART} hoy: 200 pzs → 0`);
    const d = app.usePlanStore.getState().ediDemandByDate;
    expect(d[WED] ?? []).toEqual([]);
    expect(d[TUE]).toEqual(EDI_A[TUE]);
    expect(app.usePlanStore.getState().ediTodayOrders).toEqual([]);
  });
});
