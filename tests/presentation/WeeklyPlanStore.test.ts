import { beforeEach, describe, expect, test } from 'vitest';
import { capSourceToTruck, effectiveDemand, saveDownloadedGmPlan, type EdiOrder, type GmDailyPlanRow } from '@infrastructure/index';
import { usePlanStore } from '@presentation/stores/usePlanStore';
import { LOOSE_NO_FILL } from '@presentation/components/weekly/weekLabels';
import {
  dayDownloadStatus,
  tomorrowViewDay,
  todayViewDay,
  useWeeklyPlanStore,
} from '@presentation/stores/useWeeklyPlanStore';

const MON = '20261130';
const WED = '20261202';
const FRI = '20261204';
const SPRING = 'GM SPRINGHILL';
const SPRING_ROUTE = 'SPRINGHILL_FACTORY_ZERO';
const SPRING_PART = '84000001';
const SLP = 'GM SAN LUIS P';
const SLP_ROUTE = 'SAN_LUIS_POTOSI';
const SLP_PART = '26456296';

function o(part: string, dest: string, pieces: number): EdiOrder {
  return { partCode: part, destinationName: dest, destinationId: '', pieces };
}

const initialWeekly = useWeeklyPlanStore.getState();

beforeEach(() => {
  localStorage.clear();
  usePlanStore.setState({ ediDemandByDate: {} });
  useWeeklyPlanStore.setState(initialWeekly, true);
});

describe('useWeeklyPlanStore', () => {
  // Ronda 7: antes el viernes abría la semana siguiente; ahora solo el domingo salta al lunes.
  test('init en domingo crea la semana siguiente', () => {
    useWeeklyPlanStore.getState().init('20261129');
    const s = useWeeklyPlanStore.getState();
    expect(s.today).toBe('20261129');
    expect(s.plan.weekKey).toBe('2026-11-30');
    expect(s.plan.days[0]).toBe(MON);
    expect(s.plan.days).toHaveLength(6);
    // el domingo cuenta como el lunes: Hoy = lunes, Mañana = martes
    expect(todayViewDay(s)).toBe(MON);
    expect(tomorrowViewDay(s)).toBe('20261201');
  });

  test('init en viernes abre la semana que contiene al viernes (Ronda 7)', () => {
    useWeeklyPlanStore.getState().init(FRI);
    const s = useWeeklyPlanStore.getState();
    expect(s.plan.weekKey).toBe('2026-11-30');
    expect(todayViewDay(s)).toBe(FRI);
    expect(tomorrowViewDay(s)).toBe('20261205');
  });

  test('vista Hoy/Mañana dentro de la semana', () => {
    useWeeklyPlanStore.getState().init(WED);
    const s = useWeeklyPlanStore.getState();
    expect(todayViewDay(s)).toBe(WED);
    expect(tomorrowViewDay(s)).toBe('20261203');
    // Ronda 4c: ningún día se bloquea; el lunes (pasado) se edita igual que hoy.
    expect('lockedDays' in s).toBe(false);
    s.setTruckCount(MON, SLP_ROUTE, 1);
    expect(useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === MON)).toHaveLength(1);
  });

  test('init calcula items desde ediDemandByDate y syncDemand los recalcula', () => {
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 100)] });
    useWeeklyPlanStore.getState().init(MON);
    expect(useWeeklyPlanStore.getState().items).toEqual([
      expect.objectContaining({ routeKey: SLP_ROUTE, pieces: 100, dueDay: WED }),
    ]);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 1);
    const trucksBefore = useWeeklyPlanStore.getState().plan.trucks;
    useWeeklyPlanStore.getState().syncDemand({ [FRI]: [o(SLP_PART, SLP, 40)] });
    const s = useWeeklyPlanStore.getState();
    expect(s.items).toEqual([expect.objectContaining({ pieces: 40, dueDay: FRI })]);
    expect(s.plan.trucks).toBe(trucksBefore);
  });

  test('setTruckCount + undo regresa al estado anterior; redo lo rehace', () => {
    useWeeklyPlanStore.getState().init(MON);
    const before = structuredClone(useWeeklyPlanStore.getState().plan);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 2);
    const after = useWeeklyPlanStore.getState().plan;
    expect(after.trucks).toHaveLength(2);
    expect(after.trucks[0]!.trailerTypeId).toBe('53FT_SECA');
    useWeeklyPlanStore.getState().undo();
    expect(useWeeklyPlanStore.getState().plan).toEqual(before);
    useWeeklyPlanStore.getState().redo();
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(2);
  });

  test('undo guarda como máximo 30 pasos', () => {
    useWeeklyPlanStore.getState().init(MON);
    for (let i = 1; i <= 35; i++) useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, i);
    expect(useWeeklyPlanStore.getState().history).toHaveLength(30);
  });

  test('move rechazado deja lastMessage con el texto de NO_ADVANCE', () => {
    usePlanStore.getState().setEdiDemandByDate({ [FRI]: [o(SPRING_PART, SPRING, 180)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SPRING_ROUTE, 1);
    const truck = useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === WED)!;
    const historyLen = useWeeklyPlanStore.getState().history.length;
    const r = useWeeklyPlanStore.getState().move(
      { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 2 },
      { kind: 'truck', truckId: truck.id },
    );
    expect(r).toEqual({ ok: false, reason: 'NO_ADVANCE' });
    expect(useWeeklyPlanStore.getState().lastMessage).toBe('Este destino no se puede adelantar');
    expect(useWeeklyPlanStore.getState().history).toHaveLength(historyLen);
  });

  test('move con allowAdvance (confirmado) adelanta Springhill; quitar el camión lo regresa', () => {
    usePlanStore.getState().setEdiDemandByDate({ [FRI]: [o(SPRING_PART, SPRING, 180)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SPRING_ROUTE, 1);
    const truck = useWeeklyPlanStore.getState().plan.trucks.find((t) => t.day === WED)!;
    const r = useWeeklyPlanStore.getState().move(
      { kind: 'pending', day: FRI, partCode: SPRING_PART, gmDestination: SPRING, pallets: 10, pieces: 36 },
      { kind: 'truck', truckId: truck.id },
      { allowAdvance: true },
    );
    expect(r.ok).toBe(true);
    const s = useWeeklyPlanStore.getState();
    expect(s.lastMessage).toBeNull();
    expect(s.plan.moves).toEqual([expect.objectContaining({ fromDay: FRI, toDay: WED, pieces: 36, dueDay: FRI })]);
    expect(s.plan.trucks.find((t) => t.id === truck.id)!.lines).toEqual([
      expect.objectContaining({ pieces: 36, pallets: 2, pinned: true, moveIds: [s.plan.moves[0]!.id] }),
    ]);
    s.removeTruck(truck.id);
    const after = useWeeklyPlanStore.getState();
    expect(effectiveDemand(after.items, after.plan.moves, FRI)).toEqual([expect.objectContaining({ pieces: 180 })]);
  });

  // Ronda 4b: Springhill / Factory Zero es carga suelta; "Llenar" no aplica (antes: aviso de
  // "no se puede adelantar"). El store no cambia nada y dice por qué.
  test('fillTruck / fillTruckWithPart en camión suelto: no cambia nada, sin historia y con la razón', () => {
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SPRING_PART, SPRING, 180)], [FRI]: [o(SPRING_PART, SPRING, 180)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SPRING_ROUTE, 1);
    useWeeklyPlanStore.getState().setTruckCount(WED, SPRING_ROUTE, 2);
    const plan = useWeeklyPlanStore.getState().plan;
    const second = plan.trucks.filter((t) => t.day === WED)[1]!;
    const r = useWeeklyPlanStore.getState().fillTruck(second.id, 1, true);
    expect(r).toMatchObject({ advancedPieces: 0, extraPallets: 0, blockedAdvance: false });
    expect(useWeeklyPlanStore.getState().plan).toBe(plan);
    expect(useWeeklyPlanStore.getState().history).toHaveLength(2);
    expect(useWeeklyPlanStore.getState().lastMessage).toBe(LOOSE_NO_FILL);
    useWeeklyPlanStore.setState({ lastMessage: null });
    useWeeklyPlanStore.getState().fillTruckWithPart(second.id, 0.5, SPRING_PART, SPRING);
    expect(useWeeklyPlanStore.getState().plan).toBe(plan);
    expect(useWeeklyPlanStore.getState().lastMessage).toBe(LOOSE_NO_FILL);
  });

  test('move a un id inexistente es no-op (sin historia)', () => {
    useWeeklyPlanStore.getState().init(MON);
    const plan = useWeeklyPlanStore.getState().plan;
    const r = useWeeklyPlanStore.getState().move(
      { kind: 'line', truckId: 'nope', lineId: 'nope', pallets: 1 },
      { kind: 'removed' },
    );
    expect(r.ok).toBe(true);
    expect(useWeeklyPlanStore.getState().plan).toBe(plan);
    expect(useWeeklyPlanStore.getState().history).toHaveLength(0);
  });

  test('el plan persiste entre dos init', () => {
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 3);
    const saved = useWeeklyPlanStore.getState().plan;
    useWeeklyPlanStore.setState(initialWeekly, true);
    useWeeklyPlanStore.getState().init(MON);
    const s = useWeeklyPlanStore.getState();
    expect(s.plan).toEqual(saved);
    expect(s.history).toHaveLength(0);
  });

  test('setView y selectDay', () => {
    useWeeklyPlanStore.getState().init(MON);
    expect(useWeeklyPlanStore.getState().view).toBe('week');
    useWeeklyPlanStore.getState().setView('today');
    useWeeklyPlanStore.getState().selectDay(WED);
    expect(useWeeklyPlanStore.getState().view).toBe('today');
    expect(useWeeklyPlanStore.getState().selectedDay).toBe(WED);
    useWeeklyPlanStore.getState().selectDay(null);
    expect(useWeeklyPlanStore.getState().selectedDay).toBeNull();
  });
});

describe('useWeeklyPlanStore.goToWeek', () => {
  test('semana anterior: editable (Ronda 4c), se guarda al editar; 0 regresa a la semana a planear', () => {
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().goToWeek(-1);
    let s = useWeeklyPlanStore.getState();
    expect(s.weekOffset).toBe(-1);
    expect(s.plan.weekKey).toBe('2026-11-23');
    expect(s.plan.days[0]).toBe('20261123');
    expect(localStorage.getItem('tlp.weeklyPlan.2026-11-23')).toBeNull();
    s.setTruckCount('20261123', SLP_ROUTE, 2);
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(2);
    expect(useWeeklyPlanStore.getState().history).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('tlp.weeklyPlan.2026-11-23')!).trucks).toHaveLength(2);

    useWeeklyPlanStore.getState().goToWeek(0);
    s = useWeeklyPlanStore.getState();
    expect(s.weekOffset).toBe(0);
    expect(s.plan.weekKey).toBe('2026-11-30');
  });
});

// Ronda 7: este caso usaba el viernes 27 nov (que antes abría la semana del 30). Ahora el viernes
// abre su propia semana; el domingo 29 conserva el escenario (semana del 30, la anterior es la del 23).
describe('useWeeklyPlanStore.goToWeek en domingo', () => {
  const SAT_PREV = '20261128';
  test('días pasados, hoy y sábado se editan; descargar el sábado es solo informativo', () => {
    usePlanStore.getState().setEdiDemandByDate({ [SAT_PREV]: [o(SLP_PART, SLP, 1400)] });
    useWeeklyPlanStore.getState().init('20261129');
    expect(useWeeklyPlanStore.getState().plan.weekKey).toBe('2026-11-30');
    useWeeklyPlanStore.getState().goToWeek(-1);
    const s = useWeeklyPlanStore.getState();
    expect(s.plan.weekKey).toBe('2026-11-23');
    s.setTruckCount(SAT_PREV, SLP_ROUTE, 1);
    let after = useWeeklyPlanStore.getState();
    expect(after.plan.trucks.filter((t) => t.day === SAT_PREV)).toHaveLength(1);
    expect(after.history).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('tlp.weeklyPlan.2026-11-23')!).trucks).toHaveLength(1);

    // Un día pasado también se edita (antes se ignoraba).
    after.setTruckCount('20261124', SLP_ROUTE, 1);
    expect(useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === '20261124')).toHaveLength(1);

    // Descargar el sábado solo lo registra; el plan no cambia.
    const planBefore = useWeeklyPlanStore.getState().plan;
    saveDownloadedGmPlan('2026-11-28', { GMS: 1, GMP: 1, GMM: 1, GMU: 1 }, { GMS: 2, GMP: 1, GMM: 1, GMU: 1 }, [
      { partCode: SLP_PART, gmDestination: SLP, pieces: 1400 } as GmDailyPlanRow,
    ]);
    useWeeklyPlanStore.getState().refreshDownloads();
    after = useWeeklyPlanStore.getState();
    expect(after.downloaded.has(SAT_PREV)).toBe(true);
    expect(after.plan).toBe(planBefore);
    after.setTruckCount(SAT_PREV, SLP_ROUTE, 2);
    expect(useWeeklyPlanStore.getState().plan.trucks.filter((t) => t.day === SAT_PREV)).toHaveLength(2);
  });
});

describe('useWeeklyPlanStore.init idempotente', () => {
  test('una descarga hecha desde Plan del día se registra al volver al planeador, sin congelar nada', () => {
    const TUE = '20261201';
    usePlanStore.getState().setEdiDemandByDate({ [TUE]: [o(SLP_PART, SLP, 1400)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(TUE, SLP_ROUTE, 1);
    const planned = useWeeklyPlanStore.getState().plan.trucks;
    expect(useWeeklyPlanStore.getState().downloaded.has(TUE)).toBe(false);

    saveDownloadedGmPlan('2026-12-01', { GMS: 1, GMP: 1, GMM: 1, GMU: 1 }, { GMS: 2, GMP: 1, GMM: 1, GMU: 1 }, [
      { partCode: SLP_PART, gmDestination: SLP, pieces: 1000 } as GmDailyPlanRow,
    ]);
    useWeeklyPlanStore.getState().init(MON);
    const s = useWeeklyPlanStore.getState();
    expect(s.downloaded.get(TUE)).toMatchObject({ downloads: 1 });
    // Los camiones del día descargado NO se reemplazan por lo descargado: siguen los del plan.
    expect(s.plan.trucks).toEqual(planned);

    // Las líneas del día descargado se mueven a otro día, y se le agregan camiones.
    const t = s.plan.trucks[0]!;
    const r = s.move({ kind: 'line', truckId: t.id, lineId: t.lines[0]!.id, pallets: 16 }, { kind: 'pending', day: WED });
    expect(r.ok).toBe(true);
    const after = useWeeklyPlanStore.getState();
    expect(effectiveDemand(after.items, after.plan.moves, WED)).toEqual([expect.objectContaining({ pieces: 400, dueDay: TUE })]);
    after.setTruckCount(TUE, SLP_ROUTE, 2);
    expect(useWeeklyPlanStore.getState().plan.trucks.filter((x) => x.day === TUE)).toHaveLength(2);
  });

  test('init, setTruckCount, init otra vez → conserva historia y camiones', () => {
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 2);
    useWeeklyPlanStore.getState().setView('today');
    const before = useWeeklyPlanStore.getState();
    const ids = before.plan.trucks.map((t) => t.id);
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 100)] });
    useWeeklyPlanStore.getState().init(MON);
    const s = useWeeklyPlanStore.getState();
    expect(s.history).toHaveLength(before.history.length);
    expect(s.history.length).toBeGreaterThan(0);
    expect(s.plan.trucks.map((t) => t.id)).toEqual(ids);
    expect(s.view).toBe('today');
    expect(s.items).toEqual([expect.objectContaining({ pieces: 100, dueDay: WED })]);
  });

  test('init con otro día recarga', () => {
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 2);
    useWeeklyPlanStore.getState().init(WED);
    const s = useWeeklyPlanStore.getState();
    expect(s.today).toBe(WED);
    expect(s.history).toHaveLength(0);
  });
  test('setTrailerType cambia el tipo de remolque del camión y guarda historia', () => {
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(WED, SLP_ROUTE, 1);
    const truck = useWeeklyPlanStore.getState().plan.trucks[0]!;
    expect(truck.trailerTypeId).toBe('53FT_SECA');
    useWeeklyPlanStore.getState().setTrailerType(truck.id, '48FT_SECA');
    const s = useWeeklyPlanStore.getState();
    expect(s.plan.trucks[0]!.trailerTypeId).toBe('48FT_SECA');
    expect(s.history).toHaveLength(2);
  });

  test('removeTruck quita ese camión; su carga vuelve a pendiente', () => {
    usePlanStore.getState().setEdiDemandByDate({ [MON]: [o(SLP_PART, SLP, 1400)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 2);
    const [first, second] = useWeeklyPlanStore.getState().plan.trucks;
    useWeeklyPlanStore.getState().removeTruck(first!.id);
    const s = useWeeklyPlanStore.getState();
    expect(s.plan.trucks.map((t) => t.id)).toEqual([second!.id]);
    expect(s.history).toHaveLength(2);
  });
});

describe('useWeeklyPlanStore.removeTruck con adelanto', () => {
  const THU = '20261203';
  const demandOn = (day: string) => {
    const { items, plan } = useWeeklyPlanStore.getState();
    return effectiveDemand(items, plan.moves, day).reduce((s, it) => s + it.pieces, 0);
  };

  test('jueves 3000, Llenar el lunes adelanta 1400; quitar el camión del lunes regresa todo al jueves', () => {
    usePlanStore.getState().setEdiDemandByDate({ [THU]: [o(SLP_PART, SLP, 3000)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 1);
    const truck = useWeeklyPlanStore.getState().plan.trucks[0]!;
    expect(useWeeklyPlanStore.getState().fillTruck(truck.id, 1, false).advancedPieces).toBe(1400);
    expect(demandOn(MON)).toBe(1400);
    expect(demandOn(THU)).toBe(1600);

    useWeeklyPlanStore.getState().removeTruck(truck.id);
    expect(demandOn(MON)).toBe(0);
    expect(demandOn(THU)).toBe(3000);

    useWeeklyPlanStore.getState().undo();
    expect(demandOn(MON)).toBe(1400);
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 0);
    expect(demandOn(MON)).toBe(0);
    expect(demandOn(THU)).toBe(3000);
  });
});

describe('useWeeklyPlanStore.move parcial', () => {
  test('soltar 20 tarimas en un camión con lugar para 6 mueve 6 (capSourceToTruck + move)', () => {
    usePlanStore.getState().setEdiDemandByDate({ [MON]: [o(SLP_PART, SLP, 1250)], [WED]: [o(SLP_PART, SLP, 500)] });
    useWeeklyPlanStore.getState().init(MON);
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 1); // 50 de 56 tarimas
    const truck = useWeeklyPlanStore.getState().plan.trucks[0]!;
    const src = { kind: 'pending', day: WED, partCode: SLP_PART, gmDestination: SLP, pallets: 20 } as const;
    const capped = capSourceToTruck(useWeeklyPlanStore.getState().plan, src, truck.id);
    expect(capped.moved).toBe(6);
    const r = useWeeklyPlanStore.getState().move(capped.src, { kind: 'truck', truckId: truck.id });
    expect(r.ok).toBe(true);
    const s = useWeeklyPlanStore.getState();
    expect(s.plan.moves).toEqual([expect.objectContaining({ fromDay: WED, toDay: MON, pieces: 150 })]);
    expect(s.plan.trucks[0]!.lines.at(-1)).toMatchObject({ pallets: 6, pieces: 150 });
  });
});

describe('useWeeklyPlanStore.refreshDownloads (Ronda 4c: descargar es informativo)', () => {
  const C = { GMS: 1, GMP: 1, GMM: 1, GMU: 1 };
  const ship = (iso: string, pieces = 1400) =>
    saveDownloadedGmPlan(iso, C, { ...C, GMS: 2 }, [{ partCode: SLP_PART, gmDestination: SLP, pieces } as GmDailyPlanRow]);

  test('registra el día descargado sin tocar plan ni historial; editar después lo marca como cambiado', () => {
    usePlanStore.getState().setEdiDemandByDate({ [WED]: [o(SLP_PART, SLP, 1400)], [FRI]: [o(SLP_PART, SLP, 1400)] });
    useWeeklyPlanStore.getState().init(WED);
    const st = useWeeklyPlanStore.getState();
    st.setTruckCount(WED, SLP_ROUTE, 1);
    st.setTruckCount(FRI, SLP_ROUTE, 1);
    const { plan, history } = useWeeklyPlanStore.getState();

    ship('2026-12-02');
    useWeeklyPlanStore.getState().refreshDownloads();
    let s = useWeeklyPlanStore.getState();
    expect(s.downloaded.has(WED)).toBe(true);
    expect(s.downloaded.has(FRI)).toBe(false);
    expect(s.plan).toBe(plan);
    expect(s.history).toBe(history);
    expect(dayDownloadStatus(s, WED)).toMatchObject({ changed: false });
    expect(dayDownloadStatus(s, FRI)).toBeNull();

    // Hoy (descargado) se sigue editando: quitar 16 tarimas del camión → "cambió después de descargar".
    const t = s.plan.trucks.find((x) => x.day === WED)!;
    expect(s.move({ kind: 'line', truckId: t.id, lineId: t.lines[0]!.id, pallets: 16 }, { kind: 'pending', day: FRI }).ok).toBe(true);
    s = useWeeklyPlanStore.getState();
    expect(dayDownloadStatus(s, WED)).toMatchObject({ changed: true });

    // Volver a descargar con el plan nuevo lo pone al día; deshacer vuelve a marcarlo como cambiado.
    ship('2026-12-02', 1000);
    useWeeklyPlanStore.getState().refreshDownloads();
    s = useWeeklyPlanStore.getState();
    expect(s.downloaded.get(WED)).toMatchObject({ downloads: 2 });
    expect(dayDownloadStatus(s, WED)).toMatchObject({ changed: false });
    s.undo();
    expect(dayDownloadStatus(useWeeklyPlanStore.getState(), WED)).toMatchObject({ changed: true });
  });

  test('ningún rechazo por día: fill, refill, quitar y cambiar remolque en un día pasado y descargado', () => {
    usePlanStore.getState().setEdiDemandByDate({ [MON]: [o(SLP_PART, SLP, 2800)] });
    useWeeklyPlanStore.getState().init(WED);
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 1);
    ship('2026-11-30');
    useWeeklyPlanStore.getState().refreshDownloads();
    const id = useWeeklyPlanStore.getState().plan.trucks[0]!.id;
    useWeeklyPlanStore.getState().setTrailerType(id, '48FT_SECA');
    expect(useWeeklyPlanStore.getState().plan.trucks[0]!.trailerTypeId).toBe('48FT_SECA');
    useWeeklyPlanStore.getState().setTruckCount(MON, SLP_ROUTE, 2);
    expect(useWeeklyPlanStore.getState().plan.trucks).toHaveLength(2);
    useWeeklyPlanStore.getState().removeTruck(id);
    expect(useWeeklyPlanStore.getState().plan.trucks.map((t) => t.id)).not.toContain(id);
    expect(useWeeklyPlanStore.getState().lastMessage).toBeNull();
  });
});
