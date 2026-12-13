import {
  createMealCommentSchema,
  createMealPlanSchema,
  createMenuProposalSchema,
  mealCommentResponseSchema,
  mealCommentsResponseSchema,
  mealExtraParamsSchema,
  mealPlanResponseSchema,
  mealPlansQuerySchema,
  mealPlansResponseSchema,
  mealResponseSchema,
  menuProposalResponseSchema,
  menuProposalsQuerySchema,
  putMealExtraSchema,
  putVoteSchema,
  swapMealsSchema,
  updateMealSchema,
} from '@family/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { idParamsSchema } from './params.js';

/**
 * The weekly menu (GLOSSARY: Седмично меню): plans, their meals and `menu.propose`. A proposal answers 202 at once;
 * the client polls `GET /api/menu/proposals/:id` until the status is not `pending`, then reads the plan.
 */
export const menuRoutes: FastifyPluginAsyncZod = async (app) => {
  const service = app.menu;

  app.get(
    '/api/menu/plans',
    {
      // The tablet opens the menu from the dashboard without an acting user; changes still need one.
      config: { actingUser: false },
      schema: {
        querystring: mealPlansQuerySchema,
        response: {
          200: z.union([mealPlanResponseSchema, mealPlansResponseSchema]),
        },
      },
    },
    async (request) => {
      const { query } = request;
      if ('weekStart' in query) {
        return { plan: await service.getPlan(query.weekStart) };
      }
      return { plans: await service.listPlans(query.from, query.to) };
    },
  );

  app.post(
    '/api/menu/plans',
    {
      schema: {
        body: createMealPlanSchema,
        response: { 201: mealPlanResponseSchema },
      },
    },
    async (request, reply) => {
      const plan = await service.createEmptyPlan(
        request.body.weekStart,
        request.actor.id,
      );
      return reply.code(201).send({ plan });
    },
  );

  app.delete(
    '/api/menu/plans/:id',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      await service.deletePlan(request.params.id);
      return reply.code(204).send();
    },
  );

  app.patch(
    '/api/menu/meals/:id',
    {
      schema: {
        params: idParamsSchema,
        body: updateMealSchema,
        response: { 200: mealResponseSchema },
      },
    },
    async (request) => {
      const meal = await service.updateMeal(
        request.params.id,
        request.body,
        request.actor.id,
      );
      return { meal };
    },
  );

  // GLOSSARY: Глас. A second press on the same vote is the client's `DELETE`.
  app.put(
    '/api/menu/meals/:id/vote',
    {
      schema: {
        params: idParamsSchema,
        body: putVoteSchema,
        response: { 200: mealResponseSchema },
      },
    },
    async (request) => ({
      meal: await service.vote(
        request.params.id,
        request.actor.id,
        request.body.value,
      ),
    }),
  );

  app.delete(
    '/api/menu/meals/:id/vote',
    {
      schema: { params: idParamsSchema, response: { 200: mealResponseSchema } },
    },
    async (request) => ({
      meal: await service.vote(request.params.id, request.actor.id, null),
    }),
  );

  // GLOSSARY: Допълнение към ястие (ADR-0019): its batches and „Вече е направено“ for the day, „Добави“ (an empty body) and „Махни“.
  app.put(
    '/api/menu/meals/:id/extras/:recipeId',
    {
      schema: {
        params: mealExtraParamsSchema,
        body: putMealExtraSchema,
        response: { 200: mealResponseSchema },
      },
    },
    async (request) => ({
      meal: await service.putExtra(
        request.params.id,
        request.params.recipeId,
        request.body,
      ),
    }),
  );

  app.delete(
    '/api/menu/meals/:id/extras/:recipeId',
    {
      schema: {
        params: mealExtraParamsSchema,
        response: { 200: mealResponseSchema },
      },
    },
    async (request) => ({
      meal: await service.removeExtra(
        request.params.id,
        request.params.recipeId,
      ),
    }),
  );

  // „Върни“ after the acting user's last change of the recipe, „Махни ястието от деня“ and a pick for an empty day
  // included (GLOSSARY: Глас): the api brings back what the change took (the recipe or an empty day, its why, the votes)
  // and takes its line out of the thread. No body: what comes back is what was kept. 409 without a kept change, when
  // the last one is someone else's or the meal has another recipe since, `past_meal`, `menu_reworking`; 400 for a
  // recipe that is not a dinner one any more.
  app.post(
    '/api/menu/meals/:id/restore',
    {
      schema: { params: idParamsSchema, response: { 200: mealResponseSchema } },
    },
    async (request) => ({
      meal: await service.restoreMeal(request.params.id, request.actor.id),
    }),
  );

  app.post(
    '/api/menu/meals/:id/swap',
    {
      schema: {
        params: idParamsSchema,
        body: swapMealsSchema,
        response: { 200: mealPlanResponseSchema },
      },
    },
    async (request) => ({
      plan: await service.swapMeals(
        request.params.id,
        request.body.withMealId,
        request.actor.id,
      ),
    }),
  );

  // „Извадих“ on „Извади месото“; the service worker calls it with the person's `x-acting-user`.
  app.post(
    '/api/menu/meals/:id/thawed',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      await service.markThawed(request.params.id, request.actor.id);
      return reply.code(204).send();
    },
  );

  // „Аз“ on „Кой готви довечера“: first wins; 409 `cook_taken` (`cookTakenSchema`) after.
  app.post(
    '/api/menu/meals/:id/cook-claim',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const meal = await service.claimCook(request.params.id, request.actor.id);
      await app.reminders.cookClaimed(meal, request.actor.id);
      return reply.code(204).send();
    },
  );

  // GLOSSARY: Разговор. Read for any day; written only from today on.
  app.get(
    '/api/menu/meals/:id/comments',
    {
      schema: {
        params: idParamsSchema,
        response: { 200: mealCommentsResponseSchema },
      },
    },
    async (request) => ({
      comments: await service.listComments(request.params.id),
    }),
  );

  app.post(
    '/api/menu/meals/:id/comments',
    {
      schema: {
        params: idParamsSchema,
        body: createMealCommentSchema,
        response: { 201: mealCommentResponseSchema },
      },
    },
    async (request, reply) => {
      const comment = await service.addComment(
        request.params.id,
        request.actor.id,
        request.body.body,
      );
      return reply.code(201).send({ comment });
    },
  );

  app.delete(
    '/api/menu/comments/:id',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      await service.deleteComment(request.params.id, request.actor.id);
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/menu/proposals',
    {
      schema: {
        body: createMenuProposalSchema,
        response: { 202: menuProposalResponseSchema },
      },
    },
    async (request, reply) => {
      const proposal = await service.requestProposal(
        request.body,
        request.actor.id,
      );
      return reply.code(202).send({ proposal });
    },
  );

  // The two reads of a proposal: the tablet and the TV show the week waiting for one; asking for one still needs a user.
  app.get(
    '/api/menu/proposals',
    {
      config: { actingUser: false },
      schema: {
        querystring: menuProposalsQuerySchema,
        response: { 200: menuProposalResponseSchema },
      },
    },
    async (request) => ({
      proposal: await service.getLatestProposal(request.query.weekStart),
    }),
  );

  app.get(
    '/api/menu/proposals/:id',
    {
      config: { actingUser: false },
      schema: {
        params: idParamsSchema,
        response: { 200: menuProposalResponseSchema },
      },
    },
    async (request) => ({
      proposal: await service.getProposal(request.params.id),
    }),
  );
};
