export interface FillRule {
  palletsPerFullTrailer: number;
  piecesPerFullTrailer: number;
  stackable: boolean;
  overrideDims?: { lengthIn: number; widthIn: number };
  weightPerPalletLbs?: number;
}
