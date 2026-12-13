import { AISLES, baseUnitSchema, UNIT_LABELS_BG } from '@family/shared';

/** The keys of a fixed list with what they mean, for a description: „dish = Ястие, …“. */
export function legend(labels: Record<string, string>): string {
  return Object.entries(labels)
    .map(([key, label]) => `${key} = ${label}`)
    .join(', ');
}

/** The base units of a product. */
export const BASE_UNIT_LEGEND = legend(
  Object.fromEntries(
    baseUnitSchema.options.map((unit) => [unit, UNIT_LABELS_BG[unit]]),
  ),
);

export const AISLE_LEGEND = legend(
  Object.fromEntries(AISLES.map(({ key, labelBg }) => [key, labelBg])),
);
