// Asks questions in Готвене through the real `family-cook` agent via the api's OpenClaw client and prints the answers.
// Manual check against the gateway (docs/openclaw/README.md → "Smoke преди merge"); not part of `pnpm test`.
//   pnpm --filter api ask:smoke -- [--recipe <file.json>] [--servings N] [--components N,N] [--step N] [--question "…" ...] [--expect <pattern>] [--chain] [--appliance] [--manuals none|short|long] [--timing] [--repeat N] [--save out.json]
// Without `--question` it asks the built-in cases of #272 (substitution with pulp and with whole canned tomatoes, a
// sign of doneness, scaling the servings, a question that needs a search, one outside cooking), each at its own step,
// and the follow-up questions of #273 after some of them („а колко дълго да я варя тогава?“): a follow-up goes with the
// earlier questions of its chain and the answers the agent gave them in this run (`history`, as the api sends it).
// `--chain` asks the `--question`s as one chain, each following the one before.
// Cooking changes (#276): a built-in case says whether its answer must bring a `change` (the substitutions with pulp
// and whole tomatoes) or must not (doneness, servings, outside cooking); a mismatch is a failure. A change the agent
// brings is applied for the rest of its chain, as „Промени“ does, so the follow-ups see the recipe with it, marked
// `changed`.
// New text of steps (#277): a case may also say whether its change must bring new step text (`steps`: a substitution
// that changes the method too, as bulgur for rice or onion powder for onion); every answer checks that the number of
// steps the agent sees never changes (steps are never added or removed), and a mismatch is a failure.
// Appliances and manuals (#423): the built-in cases of the appliance (`APPLIANCE_CASES`, alone with `--appliance`) are
// about a recipe for the air fryer and one for the oven: a level and a function from the manual, moving from the oven to
// the appliance, something the manual does not have and a question that has nothing to do with the appliance. They check
// the answer by patterns; what is not in the manual is to be read by a person too. Every input carries the household
// appliances with the manuals of `--manuals` (default `short`; `household-appliances.ts`). `--timing` asks every chain
// without manuals and with ones of about 4000 characters on all appliances, in turns, and compares the seconds; it
// leaves out the cases about the appliance and the search, which without a manual take another path, not a shorter input.
// Without `--recipe` the recipe is the fixture `cooking-ask.input.json` (for 4, shown for 2). `--recipe` is a recipe as
// `GET /api/recipes/:id` answers it (the body or its `recipe`), built into the input as the api does
// (`cookingAskInput`) with the household appliances (`household-appliances.ts`); `--servings` and `--step` (from 1) are then the
// screen's, and `--components` the counters of its components on the screen (GLOSSARY: Компонент, #326), by index,
// as Готвене sends them; without it a component is at the counter Готвене starts it with. `--expect` is a pattern
// (a regular expression, case-insensitive) every answer must match, e.g. the amount of pesto for the counter.
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  type AppliedCookingChange,
  applyCookingChanges,
  applyStepChanges,
  COOKING_ANSWER_MAX,
  COOKING_HISTORY_MAX,
  type CookingAskInput,
  type CookingChange,
  cookingAsk,
  recipeSchema,
  UNIT_LABELS_BG,
} from '@family/shared';
import fixtureInput from '@family/shared/fixtures/cooking-ask.input.json' with {
  type: 'json',
};
import { z } from 'zod';
import { loadOpenClawConfig } from '../src/config.js';
import { createOpenClawClient } from '../src/openclaw/client.js';
import { cookingAskInput } from '../src/services/cooking-questions.js';
import {
  householdAppliances,
  MANUALS,
  type Manuals,
} from './household-appliances.js';

const USAGE = `Usage: pnpm --filter api ask:smoke -- [--recipe <file.json>] [--servings N] [--components N,N] [--step N] [--question "…" ...] [--expect <pattern>] [--chain] [--appliance] [--manuals none|short|long] [--timing] [--repeat N] [--save out.json]
  no options          the built-in cases on the fixture recipe
  --recipe <file>     a recipe as GET /api/recipes/:id answers it; replaces the fixture recipe
  --servings <N>      the servings on the screen (with --recipe; default: the recipe's)
  --components <N,N>  the counters of the recipe's components on the screen, by index (with --recipe)
  --step <N>          the step on the screen, from 1 (default: each case's own, or 1)
  --question "…"      ask this instead of the built-in cases (repeatable)
  --expect <pattern>  every answer must match this regular expression (case-insensitive)
  --chain             the --question's are one chain: each follows the one before
  --appliance         only the built-in cases about an appliance and its manual
  --manuals <which>   the manuals of the appliances: none, short (default) or long (about 4000 characters on each)
  --timing            ask everything without manuals and with long ones, in turns, and compare the seconds
  --repeat <N>        ask every chain N times (default 1)
  --save <file>       every answer by case, as JSON
`;

const { values } = parseArgs({
  // pnpm passes the `--` of `pnpm … ask:smoke -- --question …` through.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    recipe: { type: 'string' },
    servings: { type: 'string' },
    components: { type: 'string' },
    step: { type: 'string' },
    expect: { type: 'string' },
    question: { type: 'string', multiple: true },
    chain: { type: 'boolean' },
    appliance: { type: 'boolean' },
    manuals: { type: 'string' },
    timing: { type: 'boolean' },
    repeat: { type: 'string' },
    save: { type: 'string' },
    help: { type: 'boolean' },
  },
});

function usage(problem?: string): never {
  process.stderr.write(`${problem ? `${problem}\n` : ''}${USAGE}`);
  process.exit(problem ? 2 : 0);
}

if (values.help) {
  usage();
}

function positive(name: string, value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    usage(`--${name} must be a whole number from 1.`);
  }
  return number;
}

const repeat = positive('repeat', values.repeat) ?? 1;
const servings = positive('servings', values.servings);
const step = positive('step', values.step);
if (servings !== undefined && !values.recipe) {
  usage('--servings needs --recipe: the fixture is already scaled.');
}
const components =
  values.components?.split(',').map((each) => {
    const number = positive('components', each.trim());
    if (number === undefined) {
      usage('--components are whole numbers from 1, by commas.');
    }
    return number;
  }) ?? [];
if (components.length > 0 && !values.recipe) {
  usage('--components needs --recipe: the fixture has no components.');
}
const expect =
  values.expect === undefined ? undefined : new RegExp(values.expect, 'iu');
if (values.chain && !values.question) {
  usage('--chain needs --question.');
}
if (values.appliance && (values.question || values.recipe || values.timing)) {
  usage('--appliance does not go with --question, --recipe and --timing.');
}
const manuals = MANUALS.find((each) => each === (values.manuals ?? 'short'));
if (!manuals) {
  usage(`--manuals is one of ${MANUALS.join(', ')}.`);
}
if (values.timing && values.manuals) {
  usage('--timing compares none and long: leave out --manuals.');
}

type AskRecipe = CookingAskInput['recipe'];

/**
 * One question to ask, at its step (from 1); `change`: whether the answer must bring a change, `steps`: whether that
 * change must bring new text of steps too; `expect`: patterns the answer must match when the appliances have manuals,
 * `reject`: one it must not; unchecked if absent. `recipe`: the recipe it is about, the fixture's if absent. `searches`:
 * the agent is to search the web, so it is not timed.
 */
interface Case {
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

const FIXTURE = cookingAsk.inputSchema.parse(fixtureInput);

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
type Chain = Case[];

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

const asked: Case[] =
  values.question?.map((question, index) => ({
    name: `въпрос ${index + 1}`,
    question,
    step: step ?? 1,
  })) ?? [];
const chains: Chain[] = values.question
  ? values.chain
    ? [asked]
    : asked.map((each) => [each])
  : builtIn().map((chain) =>
      chain.map((each) => ({ ...each, step: step ?? each.step })),
    );

/** The built-in cases to ask: those of the appliance are about recipes of their own, so not with `--recipe`. */
function builtIn(): Chain[] {
  const ofAppliance = APPLIANCE_CASES.map((each) => [each]);
  if (values.appliance) {
    return ofAppliance;
  }
  if (values.timing) {
    return BUILT_IN.filter((chain) => !chain.some((each) => each.searches));
  }
  return values.recipe ? BUILT_IN : [...BUILT_IN, ...ofAppliance];
}

type History = CookingAskInput['history'];

/** The recipe's steps with the changes applied in this chain (as the api does): the new text marked `changed`. */
function changedSteps(recipe: AskRecipe, applied: AppliedCookingChange[]) {
  return applyStepChanges(
    recipe.steps.map(({ text }) => ({ text })),
    applied,
  ).map(({ text, changed }, index) => ({
    number: index + 1,
    text,
    ...(changed ? { changed } : {}),
  }));
}

/** The recipe's lines, already for its shown servings, with the changes applied in this chain (as the api does). */
function changedIngredients(
  { shownServings, ingredients }: AskRecipe,
  applied: AppliedCookingChange[],
) {
  const lines = applyCookingChanges(
    // None of these recipes has a component or a change of its own.
    ingredients.map(({ name, quantity, unit, note }) => ({
      name,
      quantity,
      unit,
      ...(note === undefined ? {} : { note }),
      servings: shownServings,
    })),
    applied,
  );
  return lines.map(({ servings: _, ...line }, index) => ({ index, ...line }));
}

/**
 * The input for one case after `history` (the answered questions before it in its chain) and with the changes applied
 * in its chain: from the recipe file as the api builds it, or the case's own recipe (or the fixture) with its question and step; and
 * the number of steps of the recipe, which no change may alter.
 */
async function inputFor(): Promise<{
  build: (
    each: Case,
    history: History,
    applied: AppliedCookingChange[],
    manuals: Manuals,
  ) => unknown;
  stepCount: (each: Case) => number;
}> {
  if (!values.recipe) {
    return {
      build: (each, history, applied, manuals) => {
        const recipe = each.recipe ?? FIXTURE.recipe;
        return {
          recipe: {
            ...recipe,
            ingredients: changedIngredients(recipe, applied),
            steps: changedSteps(recipe, applied),
          },
          currentStep: each.step,
          appliances: householdAppliances(manuals),
          history,
          question: each.question,
        };
      },
      stepCount: (each) => (each.recipe ?? FIXTURE.recipe).steps.length,
    };
  }
  const file: unknown = JSON.parse(await readFile(values.recipe, 'utf8'));
  const body = z.object({ recipe: z.unknown() }).safeParse(file);
  const recipe = recipeSchema.parse(body.success ? body.data.recipe : file);
  return {
    build: (each, history, applied, manuals) =>
      cookingAskInput(
        recipe,
        {
          question: each.question,
          step: each.step - 1,
          servings: servings ?? recipe.servings,
          components,
        },
        householdAppliances(manuals),
        history,
        applied,
      ),
    stepCount: () => recipe.steps.length,
  };
}

/**
 * A change as one line: „замени 1 → консерва pulp 200 г; махни 5; добави захар 1 ч.л.; стъпка 3 → „Отцеди …““.
 */
function changeLine(change: CookingChange | undefined): string {
  if (!change) {
    return 'няма';
  }
  const product = ({
    name,
    quantity,
    unit,
  }: {
    name: string;
    quantity: number | null;
    unit: keyof typeof UNIT_LABELS_BG;
  }) =>
    [name, quantity, UNIT_LABELS_BG[unit]]
      .filter((part) => part !== null)
      .join(' ');
  return [
    ...change.ingredients.map((entry) =>
      entry.kind === 'replace'
        ? `замени ${entry.index} → ${product(entry.ingredient)}`
        : entry.kind === 'remove'
          ? `махни ${entry.index}`
          : `добави ${product(entry.ingredient)}`,
    ),
    ...change.steps.map((entry) => `стъпка ${entry.number} → „${entry.text}“`),
  ].join('; ');
}

const { build, stepCount: stepsOf } = await inputFor();
const config = loadOpenClawConfig();
// The client logs only agent, attempt, status, duration and usage; the password stays in the Authorization header.
const log = (level: string) => (details: object, message: string) =>
  process.stderr.write(`${level} ${message} ${JSON.stringify(details)}\n`);
const client = createOpenClawClient(config, {
  info: log('info'),
  warn: log('warn'),
});
if (!client) {
  process.stderr.write(
    'OPENCLAW_GATEWAY_PASSWORD is not set (in .env or the environment).\n',
  );
  process.exit(2);
}

const saved: Record<
  string,
  {
    manuals: Manuals;
    seconds: number;
    answer: string;
    change: CookingChange | null;
  }[]
> = {};
/** The seconds of every answered question by the manuals it went with. */
const times: Record<Manuals, number[]> = { none: [], short: [], long: [] };
let failed = false;
for (let attempt = 1; attempt <= repeat; attempt++) {
  // In turns, the other first in every next attempt, so that neither gets the slower minutes of the gateway.
  const modes: Manuals[] = !values.timing
    ? [manuals]
    : attempt % 2 === 1
      ? ['none', 'long']
      : ['long', 'none'];
  for (const [chain, mode] of chains.flatMap((chain) =>
    modes.map((mode) => [chain, mode] as const),
  )) {
    // The api sends the last COOKING_HISTORY_MAX answered questions of the chain; a failed one is passed over.
    let history: History = [];
    // The changes of the chain applied so far, as „Промени“ does after each answer with one.
    let applied: AppliedCookingChange[] = [];
    for (const each of chain) {
      const stepCount = stepsOf(each);
      const label = [
        each.name,
        ...(values.timing ? [`упътвания ${mode}`] : []),
        ...(repeat > 1 ? [`#${attempt}`] : []),
      ].join(' ');
      const parsed = cookingAsk.inputSchema.safeParse(
        build(each, history, applied, mode),
      );
      if (!parsed.success) {
        failed = true;
        process.stdout.write(
          `[${label}] ✗ невалиден вход:\n${z.prettifyError(parsed.error)}\n\n`,
        );
        continue;
      }
      const input: CookingAskInput = parsed.data;
      process.stderr.write(
        `→ ${config.url} openclaw/${config.cookAgent}, timeout ${config.cookTimeoutMs} ms, ${label}\n`,
      );
      const started = performance.now();
      try {
        const output = await client.complete(cookingAsk, input, {
          agent: config.cookAgent,
          timeoutMs: config.cookTimeoutMs,
        });
        const seconds = Number(
          ((performance.now() - started) / 1000).toFixed(1),
        );
        times[mode].push(seconds);
        const brought = output.change !== undefined;
        const expected =
          each.change === undefined
            ? ''
            : each.change === brought
              ? ' ✓'
              : ` ✗ очаквана ${each.change ? 'промяна' : 'без промяна'}`;
        if (each.change !== undefined && each.change !== brought) {
          failed = true;
        }
        const stepsBrought = (output.change?.steps.length ?? 0) > 0;
        const expectedSteps =
          each.steps === undefined
            ? ''
            : each.steps === stepsBrought
              ? `, ${stepsBrought ? 'с' : 'без'} нов текст на стъпка ✓`
              : ` ✗ очакван ${each.steps ? 'нов текст на стъпка' : 'без нов текст на стъпки'}`;
        if (each.steps !== undefined && each.steps !== stepsBrought) {
          failed = true;
        }
        const matches = expect === undefined || expect.test(output.answer);
        if (!matches) {
          failed = true;
        }
        const patterns =
          mode === 'none'
            ? []
            : [
                ...(each.expect ?? []).map((pattern) => ({
                  text: `Очаквано ${pattern}`,
                  ok: pattern.test(output.answer),
                })),
                ...(each.reject
                  ? [
                      {
                        text: `Без ${each.reject}`,
                        ok: !each.reject.test(output.answer),
                      },
                    ]
                  : []),
              ];
        if (patterns.some(({ ok }) => !ok)) {
          failed = true;
        }
        // Steps are never added or removed: those the agent saw after the chain's changes and those its change names.
        const outside =
          output.change?.steps.filter(
            (entry) => entry.number < 1 || entry.number > stepCount,
          ) ?? [];
        const sameSteps =
          input.recipe.steps.length === stepCount && outside.length === 0;
        if (!sameSteps) {
          failed = true;
        }
        process.stdout.write(
          [
            `[${label}] ${input.recipe.title}, ${input.recipe.shownServings} порции, стъпка ${input.currentStep} от ${input.recipe.steps.length}`,
            ...input.history.map(
              (before, index) =>
                `   Преди ${index + 1}: ${before.question} → ${before.answer}`,
            ),
            ...input.recipe.ingredients
              .filter((line) => line.changed || line.removed)
              .map(
                (line) =>
                  `   Приложено: ${line.index} ${line.name}${line.removed ? ' (махнат)' : ''}`,
              ),
            ...input.recipe.steps
              .filter((current) => current.changed)
              .map(
                (current) =>
                  `   Приложено: стъпка ${current.number} „${current.text}“`,
              ),
            ...input.recipe.components.map(
              (component) =>
                `   Компонент: ${component.name} за ${component.servings}, на екрана за ${component.shownServings}: ${input.recipe.ingredients
                  .filter(
                    (line) =>
                      line.component ===
                      input.recipe.components.indexOf(component),
                  )
                  .map(
                    (line) =>
                      `${line.name} ${line.quantity ?? ''} ${UNIT_LABELS_BG[line.unit]}`,
                  )
                  .join(', ')}`,
            ),
            `   Уред: ${input.recipe.appliance ?? 'няма'}; упътвания: ${input.appliances.map(({ name, manual }) => `${name} ${manual?.length ?? 0}`).join(', ')} знака`,
            `   Въпрос: ${input.question}`,
            `   Отговор (${output.answer.length}/${COOKING_ANSWER_MAX} знака, ${seconds} s): ${output.answer}`,
            ...(expect === undefined
              ? []
              : [`   Очаквано ${expect}: ${matches ? '✓' : '✗ го няма'}`]),
            ...patterns.map(({ text, ok }) => `   ${text}: ${ok ? '✓' : '✗'}`),
            `   Промяна: ${changeLine(output.change)}${expected}`,
            `   Стъпки: ${input.recipe.steps.length} от ${stepCount}${sameSteps ? ' ✓' : ` ✗ броят стъпки се смени${outside.length > 0 ? ` (стъпка ${outside.map((entry) => entry.number).join(', ')})` : ''}`}${expectedSteps}`,
            '',
            '',
          ].join('\n'),
        );
        saved[each.name] = [
          ...(saved[each.name] ?? []),
          {
            manuals: mode,
            seconds,
            answer: output.answer,
            change: output.change ?? null,
          },
        ];
        if (output.change) {
          applied = [
            ...applied,
            {
              change: output.change,
              servings: input.recipe.shownServings,
              components: input.recipe.components.map(
                (component) => component.shownServings,
              ),
            },
          ];
        }
        history = [
          ...history,
          { question: input.question, answer: output.answer },
        ].slice(-COOKING_HISTORY_MAX);
      } catch (error) {
        const seconds = ((performance.now() - started) / 1000).toFixed(1);
        failed = true;
        process.stderr.write(
          `✗ [${label}] след ${seconds} s: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`,
        );
      }
    }
  }
}

for (const mode of MANUALS) {
  const seconds = times[mode].toSorted((a, b) => a - b);
  if (seconds.length > 0) {
    const middle = seconds.length / 2;
    const median =
      ((seconds[Math.ceil(middle) - 1] ?? 0) +
        (seconds[Math.floor(middle)] ?? 0)) /
      2;
    const mean = seconds.reduce((sum, each) => sum + each, 0) / seconds.length;
    process.stdout.write(
      `Време, упътвания ${mode}: медиана ${median.toFixed(1)} s, средно ${mean.toFixed(1)} s, от ${seconds[0]} до ${seconds.at(-1)} s, ${seconds.length} отговора\n`,
    );
  }
}

if (values.save) {
  await writeFile(values.save, `${JSON.stringify(saved, null, 2)}\n`);
  process.stdout.write(`Изходът е записан в ${values.save}\n`);
}
process.exit(failed ? 1 : 0);
