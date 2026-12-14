import { z } from 'zod';

/** An optional text a client may set or remove: trimmed, blank and `null` mean none (`null`), left out stays left out. */
export function removableTextSchema(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((text) => text || null)
    .optional();
}
