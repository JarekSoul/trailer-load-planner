export interface TrailerType {
  id: string;
  name: string;
  lengthIn: number;
  widthIn: number;
  palletsWide: number;
  maxDestinations: number;
}

export const DEFAULT_TRAILER_TYPES: TrailerType[] = [
  {
    id: '53FT_SECA',
    name: 'Caja seca 53 ft',
    lengthIn: 636,
    widthIn: 98,
    palletsWide: 2,
    maxDestinations: 2,
  },
  {
    id: '48FT_SECA',
    name: 'Caja seca 48 ft',
    lengthIn: 576,
    widthIn: 98,
    palletsWide: 2,
    maxDestinations: 2,
  },
  {
    id: 'TORTON_24FT',
    name: 'Torton 24 ft',
    lengthIn: 288,
    widthIn: 96,
    palletsWide: 2,
    maxDestinations: 2,
  },
];
