import { describe, expect, it } from 'vitest';
import appConfig from '../../src/infrastructure/config/appConfig.json';
import { DEFAULT_ASN_DESTINATIONS, findAsnDestination } from '@domain/shipping/AsnDestinations';

describe('configuración en JSON', () => {
  it('el historial GM conserva 2 meses recientes y tiene tope de seguridad', () => {
    expect(appConfig.gmPlanHistoryKeepMonths).toBe(2);
    expect(appConfig.gmPlanHistoryHardLimit).toBe(120);
  });

  it('los destinos del ASN salen del JSON con los valores por defecto aplicados', () => {
    expect(DEFAULT_ASN_DESTINATIONS).toHaveLength(10);
    const ramos = findAsnDestination(DEFAULT_ASN_DESTINATIONS, 'GM');
    expect(ramos).toMatchObject({ plantCode: '23765', scac: 'REGA', method: 'M', packagingLevel: '4', format: 'mgo' });
    const burton = DEFAULT_ASN_DESTINATIONS.find((d) => d.gmCode === 'GM BURTON MI');
    expect(burton).toMatchObject({ altPlants: ['17798'], packagingLevel: '', format: 'burton' });
  });
});
