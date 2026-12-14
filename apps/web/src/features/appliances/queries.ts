import {
  applianceResponseSchema,
  appliancesResponseSchema,
  type ListedAppliance,
  removedApplianceResponseSchema,
  type UpdateAppliance,
} from '@family/shared';
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { apiFetch, JSON_HEADERS } from '../../api/client';
import { recipeKeys } from '../recipes/queries';

export const applianceKeys = {
  all: ['appliances'] as const,
};

/** Уредите на домакинството (GLOSSARY: Уред) по реда на добавяне. */
export function useAppliances() {
  return useQuery({
    queryKey: applianceKeys.all,
    queryFn: () =>
      apiFetch('/appliances', appliancesResponseSchema).then(
        (body) => body.appliances,
      ),
  });
}

/**
 * Оптимистичната част на промяна в списъка: `change` се вижда веднага, при грешка се връща предишният списък, а
 * накрая списъкът се чете наново.
 */
function optimisticList<TInput>(
  queryClient: QueryClient,
  change: (current: ListedAppliance[], input: TInput) => ListedAppliance[],
) {
  return {
    onMutate: async (input: TInput) => {
      await queryClient.cancelQueries({ queryKey: applianceKeys.all });
      const previous = queryClient.getQueryData<ListedAppliance[]>(
        applianceKeys.all,
      );
      queryClient.setQueryData<ListedAppliance[]>(
        applianceKeys.all,
        (current) => current && change(current, input),
      );
      return { previous };
    },
    onError: (
      _error: unknown,
      _input: TInput,
      context: { previous: ListedAppliance[] | undefined } | undefined,
    ) => {
      queryClient.setQueryData(applianceKeys.all, context?.previous);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: applianceKeys.all }),
  };
}

/** Включване или изключване: оптимистично, с връщане при грешка. */
export function useSwitchAppliance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiFetch(`/appliances/${id}`, applianceResponseSchema, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ enabled }),
      }).then((body) => body.appliance),
    ...optimisticList(
      queryClient,
      (current, { id, enabled }: { id: string; enabled: boolean }) =>
        current.map((a) => (a.id === id ? { ...a, enabled } : a)),
    ),
  });
}

/**
 * Редакцията: сменя само подаденото, `null` чисти описанието или упътването. Не е оптимистична, защото името може да е
 * заето. Рецептите носят уреда по име, затова се четат наново.
 */
export function useUpdateAppliance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, change }: { id: string; change: UpdateAppliance }) =>
      apiFetch(`/appliances/${id}`, applianceResponseSchema, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify(change),
      }).then((body) => body.appliance),
    onSuccess: (appliance) => {
      queryClient.setQueryData<ListedAppliance[]>(
        applianceKeys.all,
        (current) =>
          current?.map((a) =>
            a.id === appliance.id ? { ...a, ...appliance } : a,
          ),
      );
      void queryClient.invalidateQueries({ queryKey: recipeKeys.all });
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: applianceKeys.all }),
  });
}

/**
 * „Добави уред“, а и „Върни“ след махане: нов запис със същото име, описание, упътване и състояние, а `recipeIds` са рецептите, останали без
 * уред при махането.
 */
export function useAddAppliance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      description?: string | null;
      manual?: string | null;
      enabled?: boolean;
      recipeIds?: string[];
    }) =>
      apiFetch('/appliances', applianceResponseSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      }).then((body) => body.appliance),
    onSuccess: () => {
      // „Върни“ връща уреда и в рецептите.
      void queryClient.invalidateQueries({ queryKey: recipeKeys.all });
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: applianceKeys.all }),
  });
}

/** Махане: уредът изчезва веднага, при грешка се връща. Отговорът носи рецептите, останали без уред, за „Върни“. */
export function useRemoveAppliance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (appliance: ListedAppliance) =>
      apiFetch(`/appliances/${appliance.id}`, removedApplianceResponseSchema, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: recipeKeys.all });
    },
    ...optimisticList(queryClient, (current, appliance: ListedAppliance) =>
      current.filter((a) => a.id !== appliance.id),
    ),
  });
}
