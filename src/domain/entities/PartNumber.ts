import type { FillRule } from './FillRule';

export interface PartNumber {
  code: string;
  description: string;
  color: string;
  fillRule: FillRule;
  allowedDestinations?: string[];
}
