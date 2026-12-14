import { z } from 'zod';
import { refusalBody } from './error.js';
import { removableTextSchema } from './removable-text.js';

/** Longest name of an appliance. A name is short („мултикукър“); those kept whole from before #419 may be longer. */
export const APPLIANCE_NAME_MAX = 200;

/** Longest description of an appliance. */
export const APPLIANCE_DESCRIPTION_MAX = 500;

/** Longest manual of an appliance. */
export const APPLIANCE_MANUAL_MAX = 4000;

/**
 * A special appliance of the household (GLOSSARY: Уред), household data changed from „Настройки“ or the external chat. `name` is
 * short and in Bulgarian („мултикукър“); `description` is the model, what it can do and its limits, `null` without one;
 * `manual` (GLOSSARY: Упътване) is plain text with new lines, the functions, settings, levels and times, `null` without
 * one. Only enabled ones reach the AI.
 */
export const applianceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  manual: z.string().nullable(),
  enabled: z.boolean(),
});

export type Appliance = z.infer<typeof applianceSchema>;

/** An appliance in the list, with how many recipes are for it, the archived too. */
export const listedApplianceSchema = applianceSchema.extend({
  recipeCount: z.int().nonnegative(),
});

export type ListedAppliance = z.infer<typeof listedApplianceSchema>;

/**
 * `POST /api/appliances`: a new appliance, enabled unless said otherwise. „Върни“ after a removal sends the `recipeIds`
 * of {@link removedApplianceResponseSchema}: those recipes are for it again, unless they took another meanwhile.
 */
export const createApplianceSchema = z.object({
  name: z.string().trim().min(1).max(APPLIANCE_NAME_MAX),
  description: removableTextSchema(APPLIANCE_DESCRIPTION_MAX),
  manual: removableTextSchema(APPLIANCE_MANUAL_MAX),
  enabled: z.boolean().default(true),
  recipeIds: z.array(z.uuid()).default([]),
});

export type CreateAppliance = z.infer<typeof createApplianceSchema>;

/** `PUT /api/appliances/:id`: changes only the given fields, at least one; `null` removes the description or the manual. */
export const updateApplianceSchema = z
  .object({
    name: createApplianceSchema.shape.name.optional(),
    description: createApplianceSchema.shape.description,
    manual: createApplianceSchema.shape.manual,
    enabled: z.boolean().optional(),
  })
  .refine((change) => Object.values(change).some((v) => v !== undefined), {
    message: 'Подай поне едно от name, description, manual и enabled',
  });

export type UpdateAppliance = z.infer<typeof updateApplianceSchema>;

/** `GET /api/appliances`: in the order they were added. */
export const appliancesResponseSchema = z.object({
  appliances: z.array(listedApplianceSchema),
});

export type AppliancesResponse = z.infer<typeof appliancesResponseSchema>;

export const applianceResponseSchema = z.object({
  appliance: applianceSchema,
});

export type ApplianceResponse = z.infer<typeof applianceResponseSchema>;

/** `DELETE /api/appliances/:id`: the removed appliance and the recipes left without one, for „Върни“. */
export const removedApplianceResponseSchema = applianceResponseSchema.extend({
  recipeIds: z.array(z.uuid()),
});

export type RemovedApplianceResponse = z.infer<
  typeof removedApplianceResponseSchema
>;

/** 409 of `POST /api/appliances` and `PUT /api/appliances/:id`: the household has another appliance with this name already, in any case. */
export const applianceExistsSchema = refusalBody(
  'conflict',
  'appliance_exists',
);

export type ApplianceExists = z.infer<typeof applianceExistsSchema>;
