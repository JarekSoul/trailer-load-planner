import { describe, expect, it } from 'vitest';
import {
  canAdvanceTo,
  expectedTrucksOn,
  rulePiecesPerPallet,
  ruleTruckCapacity,
} from '@infrastructure/edi/GmShippingRules';
import { buildGmDailyPlanRows } from '@infrastructure/edi/GmDailyPlanExporter';
import { buildPackingLists } from '@infrastructure/docs/PackingListGenerator';
import { resolveGmDestination } from '@infrastructure/edi/GmCodeListAdapter';

describe('GmShippingRules', () => {
  it('piezas por tarima y capacidad por destino', () => {
    expect(rulePiecesPerPallet('26456296', 'GM SAN LUIS P')).toBe(25);
    expect(ruleTruckCapacity('26456296', 'SAN LUIS POTOSI')).toBe(1400);
    expect(ruleTruckCapacity('X1', 'GM')).toBe(768);
    expect(rulePiecesPerPallet('X1', 'RAMOS')).toBe(24);
    expect(ruleTruckCapacity('X1', 'GM ARLINGTON')).toBe(768);
  });

  it('Silao por terminación de No. de parte', () => {
    expect(rulePiecesPerPallet('85123456', 'GM SILAO')).toBe(24);
    expect(ruleTruckCapacity('85123456', 'GM SILAO')).toBe(528);
    expect(rulePiecesPerPallet('84000910', 'GM SILAO')).toBe(32);
    expect(ruleTruckCapacity('84000911', 'SILAO')).toBe(1024);
    expect(rulePiecesPerPallet('84000999', 'GM SILAO')).toBeUndefined();
  });

  it('Springhill 18 / Factory Zero 24, solo lo que piden y sin adelanto', () => {
    expect(rulePiecesPerPallet('P', 'GM SPRINGHILL')).toBe(18);
    expect(rulePiecesPerPallet('P', 'GM FACTORY ZERO')).toBe(24);
    expect(ruleTruckCapacity('P', 'GM SPRINGHILL')).toBeUndefined();
    expect(canAdvanceTo('GM SPRINGHILL')).toBe(false);
    expect(canAdvanceTo('FACTORY ZERO')).toBe(false);
    expect(canAdvanceTo('ORION')).toBe(true);
    expect(canAdvanceTo('GM BURTON MI')).toBe(true);
  });

  it('Fort Wayne es destino USA (GMU) por FedEx', () => {
    const m = resolveGmDestination('FORT WAYNE');
    expect(m.gmCode).toBe('GM FORT WAYNE');
    expect(m.invoicePrefix).toBe('GMU');
    expect(canAdvanceTo('GM FORT WAYNE')).toBe(true);
  });

  it('SLP: 2 camiones lun–mié, 3 jue–vie', () => {
    expect(expectedTrucksOn('GM SAN LUIS P', '2026-11-23')).toBe(2); // lunes
    expect(expectedTrucksOn('GM SAN LUIS P', '2026-11-25')).toBe(2); // miércoles
    expect(expectedTrucksOn('GM SAN LUIS P', '2026-11-26')).toBe(3); // jueves
    expect(expectedTrucksOn('GM SAN LUIS P', '2026-11-27')).toBe(3); // viernes
    expect(expectedTrucksOn('GM SILAO', '2026-11-27')).toBeUndefined();
  });

  it('el plan GM parte SLP en camiones de 1400 aunque el catálogo diga otra cosa', () => {
    const { rows } = buildGmDailyPlanRows({
      orders: [{ partCode: '26456296', destinationName: 'GM SAN LUIS P', destinationId: 'slp', pieces: 2800 }],
      gmCodes: [],
      deliveryDate: '2026-11-27',
      counters: { GMS: 1, GMP: 40, GMM: 1, GMU: 1 },
      partCapacities: { '26456296': 1000 },
    });
    expect(rows.map((r) => r.pieces)).toEqual([1400, 1400]);
    expect(rows.map((r) => r.invoiceNo)).toEqual(['GMP261140', 'GMP261141']);
  });

  it('el PL usa las piezas por tarima de la regla', () => {
    const [doc] = buildPackingLists({
      gmCodes: [],
      rows: [
        {
          sn: 1, customer: 'GM LLC', easCustomerCode: 'PT000117', easCode: '', partCode: '86348720',
          lizhongCode: '', pieces: 180, deliveryDate: '', trailerQty: 1, gmDestination: 'GM SPRINGHILL',
          invoiceNo: 'GMU261101', truckGroupKey: 'SPRINGHILL_FACTORY_ZERO#0',
        },
      ],
    });
    expect(doc?.lines[0]).toMatchObject({ pallets: 10, piecesPerPallet: 18 });
  });
});
