import { type CookingAskInput, cookingAsk } from '@family/shared';
import fixtureInput from '@family/shared/fixtures/cooking-ask.input.json' with {
  type: 'json',
};

/** The recipe of a question as the agent reads it. */
export type AskRecipe = CookingAskInput['recipe'];

/**
 * One question to ask, at its step (from 1); `change`: whether the answer must bring a change, `steps`: whether that
 * change must bring new text of steps too; `expect`: patterns the answer must match when the appliances have manuals,
 * `reject`: one it must not; unchecked if absent. `recipe`: the recipe it is about, the fixture's if absent. `searches`:
 * the agent is to search the web, so it is not timed.
 */
export interface Case {
  name: string;
  question: string;
  step: number;
  change?: boolean;
  steps?: boolean;
  expect?: RegExp[];
  reject?: RegExp;
  recipe?: AskRecipe;
  searches?: true;
}

/** The recipe of the cases without one of their own. */
export const FIXTURE_RECIPE: AskRecipe =
  cookingAsk.inputSchema.parse(fixtureInput).recipe;

/** For the air fryer, but its step names neither the function nor the level. */
const SALMON: AskRecipe = {
  title: 'Сьомга с копър в air fryer',
  servings: 2,
  shownServings: 2,
  ingredients: [
    { index: 0, name: 'филе от сьомга', quantity: 2, unit: 'pcs' },
    { index: 1, name: 'зехтин', quantity: 1, unit: 'tbsp' },
    { index: 2, name: 'копър', quantity: 10, unit: 'g' },
    { index: 3, name: 'сол', quantity: null, unit: 'pinch' },
  ],
  steps: [
    { number: 1, text: 'Подсуши сьомгата, намажи я със зехтина и я посоли.' },
    { number: 2, text: 'Изпечи сьомгата в air fryer-а до готовност.' },
    { number: 3, text: 'Поръси с нарязания копър и сервирай.' },
  ],
  preparation: [],
  components: [],
  appliance: 'air fryer',
};

/** For the oven, more potatoes than the air fryer takes at once. */
const POTATOES: AskRecipe = {
  title: 'Печени картофи с розмарин',
  servings: 4,
  shownServings: 4,
  ingredients: [
    { index: 0, name: 'картофи', quantity: 1, unit: 'kg' },
    { index: 1, name: 'зехтин', quantity: 3, unit: 'tbsp' },
    { index: 2, name: 'розмарин', quantity: 1, unit: 'tsp' },
    { index: 3, name: 'сол', quantity: null, unit: 'pinch' },
  ],
  steps: [
    {
      number: 1,
      text: 'Нарежи картофите на кубчета и ги овкуси със зехтина, розмарина и солта.',
    },
    { number: 2, text: 'Печи във фурната 45 минути, докато станат златисти.' },
  ],
  preparation: [{ kind: 'oven', degrees: 200, fan: 'fan' }],
  components: [],
  appliance: null,
};

/** The cases of #423, by the short manual of the air fryer (`household-appliances.ts`). */
const APPLIANCE_CASES: Case[] = [
  {
    name: 'уред: ниво и функция',
    question: 'на коя функция и на кое ниво да я сложа и за колко време',
    step: 2,
    recipe: SALMON,
    change: false,
    expect: [
      /Bake/i,
      /ниво(то)?\s*(е\s*)?2|2[\s-]*(ро|то)?\s*ниво|второ/iu,
      /185/,
    ],
  },
  {
    name: 'уред: вместо фурна',
    question: 'мога ли да ги направя в air fryer-а вместо във фурната',
    step: 2,
    recipe: POTATOES,
    change: false,
    expect: [/Air Fry/, /195/, /700|две|2 партиди|части/iu],
  },
  {
    name: 'уред: няма го в упътването',
    question: 'има ли отложен старт и как да го настроя за след 2 часа',
    step: 2,
    recipe: SALMON,
    change: false,
    expect: [/упътване/iu],
  },
  {
    name: 'уред: без връзка с уреда',
    question: 'нямам копър с какво да го заменя',
    step: 3,
    recipe: SALMON,
    change: true,
    reject: /air fryer|Bake|ниво|упътване/iu,
  },
];

/** Questions asked one after another, each a follow-up of the ones before; a single question is a chain of one. */
export type Chain = Case[];

/**
 * The cases of #272 and the follow-ups of #273 on the fixture recipe (tomatoes on step 3, chicken and rice on step 4).
 */
const BUILT_IN: Chain[] = [
  [
    {
      name: 'pulp',
      question: 'Мога ли да заменя настърганите домати с консерва pulp и как?',
      step: 3,
      change: true,
    },
    {
      name: 'pulp → колко дълго',
      question: 'а колко дълго да я варя тогава?',
      step: 3,
    },
    {
      name: 'pulp → а ако е гъста',
      question: 'ами ако стане много гъсто да сложа ли вода и колко',
      step: 3,
    },
  ],
  [
    {
      name: 'цели доматки',
      question:
        'имам само цели белени доматки от консерва става ли с тях вместо пресните',
      step: 3,
      change: true,
    },
    {
      name: 'цели доматки → сокът',
      question: 'а сока от консервата и него ли да сложа',
      step: 3,
    },
  ],
  [
    {
      name: 'булгур',
      question: 'нямам ориз мога ли с булгур и как тогава',
      step: 4,
      change: true,
      steps: true,
    },
    {
      name: 'булгур → вода',
      question: 'същата вода ли да сложа',
      step: 4,
    },
  ],
  [
    {
      name: 'лук на прах',
      question: 'свърши ми лукът имам само лук на прах как да го сложа',
      step: 2,
      change: true,
      steps: true,
    },
  ],
  [
    {
      name: 'готовност',
      question: 'как да разбера че пилето и оризът са готови',
      step: 4,
      change: false,
    },
    {
      name: 'готовност → още твърд',
      question: 'оризът е още твърд а водата свърши какво да правя',
      step: 4,
      change: false,
    },
  ],
  [
    {
      name: 'порции',
      question: 'ако дойдат още 4 души колко ориз и вода да сложа',
      step: 4,
      change: false,
    },
  ],
  [
    {
      name: 'търсене',
      question:
        'колко грама нетно тегло е консервата цели белени домати на Mutti и колко от нея да сложа',
      step: 3,
      searches: true,
    },
  ],
  [
    {
      name: 'извън готвенето',
      question: 'какво ще е времето утре в София',
      step: 2,
      change: false,
    },
  ],
];

/** The built-in cases to ask: those of the appliance are about recipes of their own, so not with `--recipe`; `--timing` leaves out the search too. */
export function builtInChains(options: {
  appliance?: boolean | undefined;
  timing?: boolean | undefined;
  recipe?: string | undefined;
}): Chain[] {
  const ofAppliance = APPLIANCE_CASES.map((each) => [each]);
  if (options.appliance) {
    return ofAppliance;
  }
  if (options.timing) {
    return BUILT_IN.filter((chain) => !chain.some((each) => each.searches));
  }
  return options.recipe ? BUILT_IN : [...BUILT_IN, ...ofAppliance];
}
