import type { RecipeSuggestInput } from '@family/shared';

/**
 * The household appliances (GLOSSARY: Уред) the smokes send, all enabled: those of `0023_seed_appliances` as
 * `0056_seed_appliance_descriptions` leaves them.
 */
export const HOUSEHOLD_APPLIANCES: RecipeSuggestInput['appliances'] = [
  { name: 'air fryer', description: 'Cosori CAF-R121-KEU' },
  {
    name: 'мултикукър',
    description:
      'Ninja SmartLid OL750EU; готвене под налягане, на пара, бавно готвене, air fryer',
  },
  { name: 'sous vide', description: null },
  {
    name: 'вакуум машина',
    description: 'само за сухи продукти, не за течности и маринати с течност',
  },
  {
    name: 'кухненски робот ×2',
    description:
      'Bosch MUM5, Philips 7778; месене, разбиване, рендосване, нарязване',
  },
  { name: 'пасатор', description: null },
];
