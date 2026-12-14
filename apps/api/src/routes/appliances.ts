import {
  applianceExistsSchema,
  applianceResponseSchema,
  appliancesResponseSchema,
  createApplianceSchema,
  removedApplianceResponseSchema,
  updateApplianceSchema,
} from '@family/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  addAppliance,
  changeAppliance,
  getAppliances,
  removeAppliance,
} from '../services/appliances.js';
import { idParamsSchema } from './params.js';

/** The household's appliances (GLOSSARY: Уред), changed from „Настройки“. */
export const appliancesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/api/appliances',
    {
      schema: { response: { 200: appliancesResponseSchema } },
      // The kiosk opens the manual from the recipe and from Готвене, without an acting user.
      config: { actingUser: false },
    },
    async () => ({ appliances: await getAppliances(app.db) }),
  );

  app.post(
    '/api/appliances',
    {
      schema: {
        body: createApplianceSchema,
        response: { 201: applianceResponseSchema, 409: applianceExistsSchema },
      },
    },
    async (request, reply) => {
      const appliance = await addAppliance(app.db, request.body);
      return reply.code(201).send({ appliance });
    },
  );

  app.put(
    '/api/appliances/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateApplianceSchema,
        response: { 200: applianceResponseSchema, 409: applianceExistsSchema },
      },
    },
    async (request) => {
      const { appliance } = await changeAppliance(
        app.db,
        request.params.id,
        request.body,
      );
      return { appliance };
    },
  );

  app.delete(
    '/api/appliances/:id',
    {
      schema: {
        params: idParamsSchema,
        response: { 200: removedApplianceResponseSchema },
      },
    },
    (request) => removeAppliance(app.db, request.params.id),
  );
};
