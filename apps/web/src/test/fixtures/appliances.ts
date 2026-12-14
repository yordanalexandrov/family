import type { ListedAppliance } from '@family/shared';

/** Уредите на домакинството по data миграцията на api (`0023_seed_appliances`, разделени от `0056_seed_appliance_descriptions`). */
export const seedAppliances: ListedAppliance[] = [
  {
    id: 'a0000000-0000-4000-8000-000000000001',
    name: 'air fryer',
    description: 'Cosori CAF-R121-KEU',
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
  {
    id: 'a0000000-0000-4000-8000-000000000002',
    name: 'мултикукър',
    description:
      'Ninja SmartLid OL750EU; готвене под налягане, на пара, бавно готвене, air fryer',
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
  {
    id: 'a0000000-0000-4000-8000-000000000003',
    name: 'sous vide',
    description: null,
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
  {
    id: 'a0000000-0000-4000-8000-000000000004',
    name: 'вакуум машина',
    description: 'само за сухи продукти, не за течности и маринати с течност',
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
  {
    id: 'a0000000-0000-4000-8000-000000000005',
    name: 'кухненски робот ×2',
    description:
      'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
  {
    id: 'a0000000-0000-4000-8000-000000000006',
    name: 'пасатор',
    description: null,
    manual: null,
    enabled: true,
    recipeCount: 0,
  },
];
