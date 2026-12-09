import { XLSX, loadXlsx } from './xlsxLoader';
import type { PlanExporter } from '@application/ports';
import type { Destination, LoadPlan } from '@domain/entities';

export class ExcelPlanExporter implements PlanExporter {
  constructor(private readonly getDestinations: () => Promise<Destination[]> = async () => []) {}

  async export(plan: LoadPlan): Promise<Blob> {
    await loadXlsx();
    const destinations = await this.getDestinations();
    const destNames = new Map(destinations.map((d) => [d.id, d.name]));

    const rows: Record<string, string | number>[] = [];

    for (const trailer of plan.trailers) {
      const groups = new Map<
        string,
        { destinationId: string; partCode: string; pallets: number; pieces: number; occupancy: number }
      >();

      for (const pallet of trailer.pallets) {
        const key = `${pallet.destinationId}::${pallet.partCode}`;
        const existing = groups.get(key) ?? {
          destinationId: pallet.destinationId,
          partCode: pallet.partCode,
          pallets: 0,
          pieces: 0,
          occupancy: 0,
        };
        existing.pallets += 1;
        existing.pieces += pallet.pieces;
        existing.occupancy += pallet.occupancy;
        groups.set(key, existing);
      }

      if (groups.size === 0) {
        rows.push({
          Fecha: plan.date,
          Camion: trailer.id,
          Destino: '-',
          NoParte: '-',
          Tarimas: 0,
          Piezas: 0,
          Posiciones: 0,
          'Ocupacion%': 0,
        });
      } else {
        for (const group of groups.values()) {
          rows.push({
            Fecha: plan.date,
            Camion: trailer.id,
            Destino: destNames.get(group.destinationId) ?? group.destinationId,
            NoParte: group.partCode,
            Tarimas: group.pallets,
            Piezas: Math.round(group.pieces),
            Posiciones: Math.round(group.occupancy * 26 * 10) / 10,
            'Ocupacion%': Math.round(group.occupancy * 1000) / 10,
          });
        }
      }
    }

    const detailRows = plan.trailers.flatMap((trailer) =>
      trailer.pallets.map((pallet, idx) => ({
        Fecha: plan.date,
        Camion: trailer.id,
        Posicion: idx + 1,
        Destino: destNames.get(pallet.destinationId) ?? pallet.destinationId,
        NoParte: pallet.partCode,
        Piezas: pallet.pieces,
        'Ocupacion%': Math.round(pallet.occupancy * 1000) / 10,
        Bloqueada: pallet.locked ? 'Sí' : 'No',
      })),
    );

    const wb = XLSX.utils.book_new();
    const planSheet = XLSX.utils.json_to_sheet(rows);
    const detailSheet = XLSX.utils.json_to_sheet(detailRows);
    XLSX.utils.book_append_sheet(wb, planSheet, 'Plan_Carga');
    XLSX.utils.book_append_sheet(wb, detailSheet, 'Detalle_Tarimas');

    const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  }
}
