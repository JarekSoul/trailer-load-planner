/**
 * PackagingException (dominio)
 * Excepción de empaque de un solo uso: un camión de un día salió con otro empaque que el estándar
 * (p. ej. tarimas de madera: 42 × 30 = 1,260 en lugar de 56 × 25 = 1,400).
 * Vale solo para ese camión y esa fecha; no toca el catálogo ni los demás días.
 */

/** Un renglón de empaque: `pallets` tarimas de `piecesPerPallet` piezas cada una. */
export interface PackagingSplit {
  pallets: number;
  piecesPerPallet: number;
}

export interface PackagingException {
  /** Fecha de entrega "YYYY-MM-DD" del plan */
  date: string;
  partCode: string;
  /** Código GM del destino (resolveGmDestination().gmCode) */
  gmDestination: string;
  /** Camión de esa parte y destino en la fecha (0 = el primero). Coincide con el orden de los renglones del plan. */
  truckIndex: number;
  /** Uno o más renglones de empaque; sus piezas reales reemplazan las planeadas. */
  splits: PackagingSplit[];
  note?: string;
}

export const splitsPieces = (splits: PackagingSplit[]): number =>
  splits.reduce((s, x) => s + x.pallets * x.piecesPerPallet, 0);

export const splitsPallets = (splits: PackagingSplit[]): number =>
  splits.reduce((s, x) => s + x.pallets, 0);

/** "42×30" o "20×25 + 22×30" */
export const describeSplits = (splits: PackagingSplit[]): string =>
  splits.map((x) => `${x.pallets}×${x.piecesPerPallet}`).join(' + ');

/** null si los renglones son válidos; si no, el motivo en español. */
export function validateSplits(splits: PackagingSplit[]): string | null {
  if (splits.length === 0) return 'Agrega al menos un renglón de empaque.';
  for (const s of splits) {
    if (!Number.isInteger(s.pallets) || s.pallets <= 0) return 'Las tarimas deben ser un número entero mayor a 0.';
    if (!Number.isInteger(s.piecesPerPallet) || s.piecesPerPallet <= 0) return 'Las piezas por tarima deben ser un número entero mayor a 0.';
  }
  return null;
}

const norm = (s: string) => s.trim().toUpperCase();

export function findPackagingException(
  list: readonly PackagingException[],
  date: string,
  partCode: string,
  gmDestination: string,
  truckIndex: number,
): PackagingException | undefined {
  return list.find(
    (e) =>
      e.date === date &&
      norm(e.partCode) === norm(partCode) &&
      norm(e.gmDestination) === norm(gmDestination) &&
      e.truckIndex === truckIndex,
  );
}

/**
 * Separación de un envío exacto: pallets completos y un pallet con el sobrante.
 * 143 con 20 por pallet → 7×20 + 1×3. Si es múltiplo exacto devuelve solo los completos.
 */
export function exactSplits(pieces: number, piecesPerPallet: number): PackagingSplit[] {
  if (!(pieces > 0) || !(piecesPerPallet > 0) || !Number.isInteger(pieces) || !Number.isInteger(piecesPerPallet)) return [];
  const full = Math.floor(pieces / piecesPerPallet);
  const rest = pieces - full * piecesPerPallet;
  return [
    ...(full > 0 ? [{ pallets: full, piecesPerPallet }] : []),
    ...(rest > 0 ? [{ pallets: 1, piecesPerPallet: rest }] : []),
  ];
}
