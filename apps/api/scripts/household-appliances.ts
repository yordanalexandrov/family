import {
  APPLIANCE_MANUAL_MAX,
  type CookingAskInput,
  type RecipeSuggestInput,
} from '@family/shared';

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

/**
 * Which manuals (GLOSSARY: Упътване) the appliances carry: `none`, `short` (of the air fryer and the multicooker only) or
 * `long` (of every appliance, just under {@link APPLIANCE_MANUAL_MAX}).
 */
export const MANUALS = ['none', 'short', 'long'] as const;

export type Manuals = (typeof MANUALS)[number];

/** Written for the smokes, not taken from the real booklets: the agent can know these levels and times only from here. */
const SHORT_MANUALS: Record<string, string> = {
  'air fryer': `Функции: Air Fry (силен вентилатор, хрупкаво), Roast (месо), Bake (риба, сладкиши), Grill (само горен реотан).
Нива на решетката: 1 (долу), 2, 3 (горе).
Загряване: 3 мин преди Bake и Roast; за Air Fry не се загрява.
Риба: филе сьомга 150–200 g: Bake, 185 °C, ниво 2, 11–13 мин, без обръщане.
Картофи на кубчета: Air Fry, 195 °C, ниво 1, 22–25 мин, разклаща се на половината; най-много 700 g наведнъж.
Пилешки бутчета: Roast, 190 °C, ниво 1, 28–30 мин.
Хартия за печене: само с храна върху нея.`,
  мултикукър: `Функции: Pressure Cook (под налягане, High или Low), Steam, Slow Cook, Sear/Sauté (нива 1–5), Air Fry.
Под налягане: поне 250 ml течност, пълни се най-много до 2/3; за ориз и бобови до 1/2.
Ориз: Pressure Cook, High, 2 мин, 1:1 с вода, после 10 мин естествено изпускане.
Телешко на кубчета: Pressure Cook, High, 35 мин, 15 мин естествено изпускане.
Запържване: Sear/Sauté, ниво 4, без капак.
Air Fry: с капака за печене, без течност на дъното.`,
};

const PRODUCTS = [
  'моркови',
  'тиквички',
  'карфиол',
  'броколи',
  'чушки',
  'патладжан',
  'гъби',
  'тиква',
  'цвекло',
  'зелен фасул',
  'свинско филе',
  'агнешко',
  'пуешко филе',
  'кюфтета',
  'скариди',
  'треска',
  'пъстърва',
  'тофу',
  'яйца',
  'тесто за хляб',
];

/** The manual with settings for more products and amounts, as many whole lines as fit a manual. */
function lengthened(name: string): string {
  let manual =
    SHORT_MANUALS[name] ??
    'Настройки: степен 1 (бавно) до 5 (бързо). Почиства се с влажна кърпа, изключен от контакта.';
  for (let at = 0; ; at++) {
    const product = PRODUCTS[at % PRODUCTS.length];
    const round = Math.floor(at / PRODUCTS.length);
    const minutes = 4 + ((at * 7) % 23);
    const line = `\n${product}, ${200 + round * 150} g: степен ${1 + (at % 5)}, ${minutes}–${minutes + 3} мин, проверка след ${Math.ceil(minutes / 2)} мин.`;
    if (manual.length + line.length > APPLIANCE_MANUAL_MAX) {
      return manual;
    }
    manual += line;
  }
}

/** {@link HOUSEHOLD_APPLIANCES} as `cooking.ask` sends them, with these manuals. */
export function householdAppliances(
  manuals: Manuals,
): CookingAskInput['appliances'] {
  return HOUSEHOLD_APPLIANCES.map((appliance) => ({
    ...appliance,
    manual:
      manuals === 'none'
        ? null
        : manuals === 'short'
          ? (SHORT_MANUALS[appliance.name] ?? null)
          : lengthened(appliance.name),
  }));
}
