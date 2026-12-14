import type {
  Appliance,
  ListedAppliance,
  UpdateAppliance,
} from '@family/shared';
import { HttpResponse, http } from 'msw';
import { seedAppliances } from './fixtures/appliances';
import { apiError, server } from './msw';

export { seedAppliances };

export interface AppliancesApi {
  /** Текущите уреди на „сървъра“. */
  appliances: ListedAppliance[];
  /** Рецептите, които махането оставя без уред. */
  recipeIds: string[];
  /** Заявките, които са променили нещо, по реда си. */
  requests: { method: string; path: string; body?: unknown }[];
}

/** `/api/appliances` в паметта: четене, промяна само на подаденото, добавяне, махане и 409 при заето име. */
export function serveAppliances(
  initial: ListedAppliance[] = seedAppliances,
  recipeIds: string[] = [],
): AppliancesApi {
  const api: AppliancesApi = {
    appliances: structuredClone(initial),
    recipeIds,
    requests: [],
  };
  let next = 1;
  const nameTaken = (name: string | undefined, id?: unknown) =>
    api.appliances.some(
      (a) => a.id !== id && a.name.toLowerCase() === name?.trim().toLowerCase(),
    );
  const refuseTakenName = () =>
    apiError(409, 'conflict', 'Този уред вече е в списъка', 'appliance_exists');
  server.use(
    http.get('/api/appliances', () =>
      HttpResponse.json({ appliances: api.appliances }),
    ),
    http.post('/api/appliances', async ({ request }) => {
      const body = (await request.json()) as {
        name: string;
        description?: string | null;
        manual?: string | null;
        enabled?: boolean;
        recipeIds?: string[];
      };
      api.requests.push({ method: 'POST', path: '/api/appliances', body });
      if (nameTaken(body.name)) {
        return refuseTakenName();
      }
      const appliance: Appliance = {
        id: `b0000000-0000-4000-8000-${String(next++).padStart(12, '0')}`,
        name: body.name.trim(),
        description: body.description ?? null,
        manual: body.manual ?? null,
        enabled: body.enabled ?? true,
      };
      api.appliances.push({
        ...appliance,
        recipeCount: body.recipeIds?.length ?? 0,
      });
      return HttpResponse.json({ appliance }, { status: 201 });
    }),
    http.put('/api/appliances/:id', async ({ request, params }) => {
      const body = (await request.json()) as UpdateAppliance;
      const path = `/api/appliances/${params.id}`;
      api.requests.push({ method: 'PUT', path, body });
      const appliance = api.appliances.find((a) => a.id === params.id);
      if (!appliance) {
        return HttpResponse.json(
          { error: 'not_found', message: 'Няма такъв уред' },
          { status: 404 },
        );
      }
      if (nameTaken(body.name, params.id)) {
        return refuseTakenName();
      }
      Object.assign(appliance, body);
      return HttpResponse.json({ appliance });
    }),
    http.delete('/api/appliances/:id', ({ params }) => {
      api.requests.push({
        method: 'DELETE',
        path: `/api/appliances/${params.id}`,
      });
      const appliance = api.appliances.find((a) => a.id === params.id);
      api.appliances = api.appliances.filter((a) => a.id !== params.id);
      return HttpResponse.json({ appliance, recipeIds: api.recipeIds });
    }),
  );
  return api;
}
