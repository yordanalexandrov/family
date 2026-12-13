import { describe, expect, it } from 'vitest';
import { chicken, salt } from '../../test/recipes';
import type { PreparationItemValues } from '../preparation/preparation-values';
import {
  type ComponentValues,
  emptyIngredientRow,
  emptyRecipeFormValues,
  type IngredientRowValues,
  type RecipeFormValues,
} from '../recipes/recipe-form-values';
import { mergePart, type PartToMerge, unmergePart } from './merge-part';

const photoId = 'ffffffff-0000-4000-8000-000000000001';

function form(values: Partial<RecipeFormValues>): RecipeFormValues {
  return { ...emptyRecipeFormValues(), servings: '4', ...values };
}

function row(
  query: string,
  values: Partial<IngredientRowValues> = {},
): IngredientRowValues {
  return emptyIngredientRow({ query, quantity: '100', ...values });
}

function prep(
  values: Partial<PreparationItemValues> = {},
): PreparationItemValues {
  return {
    kind: 'other',
    degrees: '',
    fan: 'fan',
    rack: '',
    text: 'извади тавата',
    minutesBefore: null,
    ...values,
  };
}

const oven = (degrees: string) => prep({ kind: 'oven', degrees, text: '' });

function component(name: string, servings = '2'): ComponentValues {
  return { key: `component-${name}`, name, servings };
}

const main = form({
  title: 'Пилешко с ориз',
  steps: [{ text: 'Изпечи пилето.' }, { text: 'Залей с чимичури.' }],
  ingredients: [row('пиле', { ingredient: chicken })],
});

function part(
  values: Partial<RecipeFormValues> = {},
  id = 'sauce',
): PartToMerge {
  return {
    id,
    values: form({
      title: 'Чимичури',
      steps: [{ text: 'Накълцай магданоза.', photoId }, { text: 'Разбъркай.' }],
      ingredients: [row('магданоз'), row('сол', { ingredient: salt })],
      ...values,
    }),
    suggested: { title: 'Чимичури' },
  };
}

/** Основната след сливането на `parts`, едно след друго. */
function merged(into: RecipeFormValues, ...parts: PartToMerge[]) {
  return parts.reduce((values, next) => {
    const result = mergePart(values, next);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    return result.values;
  }, into);
}

function reasonOf(into: RecipeFormValues, next: PartToMerge) {
  const result = mergePart(into, next);
  return result.ok ? undefined : result.reason;
}

/** Редовете накратко: име, количество, единица и името на компонента. */
function lines(values: RecipeFormValues) {
  return values.ingredients.map((line) => [
    line.query,
    line.quantity,
    line.unit,
    values.components.find(({ key }) => key === line.component)?.name ?? null,
  ]);
}

const stepTexts = (values: RecipeFormValues) =>
  values.steps.map(({ text }) => text);

const preparationOf = (values: RecipeFormValues) =>
  values.preparation.map(({ kind, text, degrees }) => [kind, text || degrees]);

const componentsOf = (values: RecipeFormValues) =>
  values.components.map(({ name, servings }) => [name, servings]);

describe('mergePart', () => {
  it('при еднакви порции продуктите стават главни редове, а стъпките със снимките са преди тези на основната', () => {
    const result = merged(main, part());

    expect(lines(result)).toEqual([
      ['пиле', '100', 'g', null],
      ['магданоз', '100', 'g', null],
      ['сол', '100', 'g', null],
    ]);
    expect(result.components).toEqual([]);
    expect(stepTexts(result)).toEqual([
      'Накълцай магданоза.',
      'Разбъркай.',
      'Изпечи пилето.',
      'Залей с чимичури.',
    ]);
    expect(result.steps[0]?.photoId).toBe(photoId);
    expect(result.title).toBe('Пилешко с ориз');
  });

  it('при различни порции продуктите стават компонент с редактираното име и порциите на частта', () => {
    const result = merged(
      main,
      part({ title: ' Зелено чимичури ', servings: '6' }),
    );

    expect(componentsOf(result)).toEqual([['Зелено чимичури', '6']]);
    expect(lines(result)).toEqual([
      ['пиле', '100', 'g', null],
      ['магданоз', '100', 'g', 'Зелено чимичури'],
      ['сол', '100', 'g', 'Зелено чимичури'],
    ]);
  });

  it('при 3 компонента продуктите се мащабират до порциите на основната и стават главни редове', () => {
    const full = form({
      ...main,
      components: [component('Тесто'), component('Плънка'), component('Крем')],
    });

    const result = merged(
      full,
      part({
        servings: '8',
        ingredients: [
          row('зехтин', { quantity: '1,5', unit: 'l' }),
          row('чесън', { quantity: '3', unit: 'pcs' }),
          row('сол', { quantity: '', unit: 'pinch' }),
          row('без количество', { quantity: '' }),
        ],
      }),
    );

    expect(componentsOf(result)).toHaveLength(3);
    expect(lines(result).slice(1)).toEqual([
      ['зехтин', '750', 'ml', null],
      ['чесън', '1.5', 'pcs', null],
      ['сол', '', 'pinch', null],
      ['без количество', '', 'g', null],
    ]);
  });

  it('компонент, добавен в частта при редакция, минава по същите правила', () => {
    const own = component('Паста от чушки', '3');
    const withOwn = part({
      servings: '6',
      components: [own],
      ingredients: [row('магданоз'), row('чушка', { component: own.key })],
    });

    expect(lines(merged(main, withOwn)).slice(1)).toEqual([
      ['магданоз', '100', 'g', 'Чимичури'],
      ['чушка', '100', 'g', 'Паста от чушки'],
    ]);
    const almostFull = form({
      ...main,
      components: [component('Тесто'), component('Плънка')],
    });
    expect(lines(merged(almostFull, withOwn)).slice(1)).toEqual([
      ['магданоз', '100', 'g', 'Чимичури'],
      ['чушка', '133.333', 'g', null],
    ]);
  });

  it('без верни порции или с твърде дълго име на компонент не слива и казва защо', () => {
    expect(reasonOf(main, part({ servings: '' }))).toMatch(
      /порциите на „Чимичури“/,
    );
    expect(reasonOf(form({ ...main, servings: 'x' }), part())).toMatch(
      /порциите на рецептата/,
    );
    const title = 'Сос от печени чушки с козе сирене и орехи';
    expect(title).toHaveLength(41);
    expect(reasonOf(main, part({ title, servings: '6' }))).toMatch(
      /до 40 знака/,
    );
    // При еднакви порции името не се ползва.
    expect(reasonOf(main, part({ title }))).toBeUndefined();
  });

  it('подготовката се добавя след тази на основната, а фурната влиза като фурна, ако основната няма', () => {
    const result = merged(
      form({ ...main, preparation: [prep({ text: 'извади пилето' })] }),
      part({ preparation: [oven('180'), prep({ text: 'извади зехтина' })] }),
    );

    expect(preparationOf(result)).toEqual([
      ['other', 'извади пилето'],
      ['oven', '180'],
      ['other', 'извади зехтина'],
    ]);
  });

  it('фурната остава една: същата не се повтаря, а другата става текст', () => {
    const baked = form({ ...main, preparation: [oven('200')] });

    expect(
      preparationOf(merged(baked, part({ preparation: [oven('200')] }))),
    ).toEqual([['oven', '200']]);
    expect(
      preparationOf(merged(baked, part({ preparation: [oven('180')] }))),
    ).toEqual([
      ['oven', '200'],
      ['other', 'фурна 180° · с вентилатор'],
    ]);
  });

  it('подготовка над 8 неща или невярна не се слива и казва защо', () => {
    const items = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        prep({ text: `нещо ${index}` }),
      );
    const six = form({ ...main, preparation: items(6) });

    expect(reasonOf(six, part({ preparation: items(2) }))).toBeUndefined();
    expect(reasonOf(six, part({ preparation: items(4) }))).toMatch(
      /10 неща, а може най-много 8. Махни 2/,
    );
    expect(
      reasonOf(main, part({ preparation: [prep({ text: 'а'.repeat(61) })] })),
    ).toMatch(/подготовката на „Чимичури“/);
  });
});

describe('unmergePart', () => {
  it('маха само дошлото от частта, и редактирано и разместено; другите промени остават', () => {
    const before = form({
      ...main,
      preparation: [prep({ text: 'извади пилето' })],
    });
    const result = merged(
      before,
      part({ servings: '6', preparation: [prep({ text: 'извади зехтина' })] }),
    );
    const key = result.components[0]?.key;
    const edited: RecipeFormValues = {
      ...result,
      title: 'Пиле',
      steps: [
        ...result.steps
          .slice(1)
          .map((step) => ({ ...step, text: `${step.text}!` })),
        ...result.steps.slice(0, 1),
      ],
      preparation: result.preparation.map((item) => ({
        ...item,
        text: `${item.text}!`,
      })),
      components: result.components.map((item) => ({
        ...item,
        name: 'Друго име',
      })),
      ingredients: [
        // Свой ред на основната, преместен в компонента на частта.
        ...result.ingredients.map((line) =>
          line.query === 'пиле'
            ? { ...line, component: key }
            : { ...line, component: undefined, quantity: '7' },
        ),
        row('лук'),
      ],
    };

    const undone = unmergePart(edited, 'sauce');

    expect(undone.title).toBe('Пиле');
    expect(stepTexts(undone)).toEqual([
      'Изпечи пилето.!',
      'Залей с чимичури.!',
    ]);
    expect(preparationOf(undone)).toEqual([['other', 'извади пилето!']]);
    expect(undone.components).toEqual([]);
    expect(lines(undone)).toEqual([
      ['пиле', '100', 'g', null],
      ['лук', '100', 'g', null],
    ]);
    expect(undone.ingredients[0]?.component).toBeUndefined();
  });

  it('две части се връщат в произволен ред', () => {
    const sauce = part({ servings: '6', preparation: [oven('200')] });
    const side = part(
      {
        title: 'Картофи',
        steps: [{ text: 'Изпечи картофите.' }],
        ingredients: [row('картоф')],
        preparation: [oven('200')],
      },
      'side',
    );
    const both = merged(main, sauce, side);

    expect(stepTexts(both)).toEqual([
      'Накълцай магданоза.',
      'Разбъркай.',
      'Изпечи картофите.',
      'Изпечи пилето.',
      'Залей с чимичури.',
    ]);
    const onlySide = unmergePart(both, 'sauce');
    expect(stepTexts(onlySide)[0]).toBe('Изпечи картофите.');
    expect(lines(onlySide).map(([name]) => name)).toEqual(['пиле', 'картоф']);
    // Фурната на останалата част не си отива с другата.
    expect(preparationOf(onlySide)).toEqual([['oven', '200']]);
    const onlySauce = unmergePart(both, 'side');
    expect(componentsOf(onlySauce)).toEqual([['Чимичури', '6']]);
    expect(preparationOf(onlySauce)).toEqual([['oven', '200']]);
    expect(unmergePart(onlySide, 'side')).toEqual(main);
    expect(unmergePart(onlySauce, 'sauce')).toEqual(main);
  });

  describe('фурната на оставащата част, станала текст заради фурната на върнатата', () => {
    const sauce = part({ preparation: [oven('180')] });
    const side = part(
      { title: 'Картофи', preparation: [oven('200'), prep()] },
      'side',
    );
    const both = merged(main, sauce, side);
    const withSideOven = (
      change: (
        item: PreparationItemValues,
      ) => RecipeFormValues['preparation'][number][],
    ): RecipeFormValues => ({
      ...both,
      preparation: both.preparation.flatMap((item) =>
        item.text.startsWith('фурна') ? change(item) : [item],
      ),
    });

    it('става пак фурна на мястото си и си отива с частта си', () => {
      expect(preparationOf(both)).toEqual([
        ['oven', '180'],
        ['other', 'фурна 200° · с вентилатор'],
        ['other', 'извади тавата'],
      ]);

      const onlySide = unmergePart(both, 'sauce');

      expect(preparationOf(onlySide)).toEqual([
        ['oven', '200'],
        ['other', 'извади тавата'],
      ]);
      expect(preparationOf(merged(onlySide, sauce))).toEqual([
        ['oven', '200'],
        ['other', 'извади тавата'],
        ['other', 'фурна 180° · с вентилатор'],
      ]);
      expect(unmergePart(onlySide, 'side')).toEqual(main);
    });

    it('редактирана остава, както е написана, а махната не се връща', () => {
      const edited = withSideOven((item) => [
        { ...item, text: 'загрей фурната на 200' },
      ]);
      const timed = withSideOven((item) => [{ ...item, minutesBefore: 30 }]);
      const removed = withSideOven(() => []);

      expect(preparationOf(unmergePart(edited, 'sauce'))[0]).toEqual([
        'other',
        'загрей фурната на 200',
      ]);
      expect(preparationOf(unmergePart(timed, 'sauce'))[0]).toEqual([
        'other',
        'фурна 200° · с вентилатор',
      ]);
      expect(preparationOf(unmergePart(removed, 'sauce'))).toEqual([
        ['other', 'извади тавата'],
      ]);
    });

    it('при още една такава част фурна става само първата', () => {
      const third = part(
        { title: 'Гъби', preparation: [oven('220')] },
        'mushrooms',
      );

      expect(preparationOf(unmergePart(merged(both, third), 'sauce'))).toEqual([
        ['oven', '200'],
        ['other', 'извади тавата'],
        ['other', 'фурна 220° · с вентилатор'],
      ]);
    });

    it('остава текст, докато основната има своя фурна', () => {
      const baked = form({ ...main, preparation: [oven('250')] });

      expect(
        preparationOf(unmergePart(merged(baked, sauce, side), 'sauce')),
      ).toEqual([
        ['oven', '250'],
        ['other', 'фурна 200° · с вентилатор'],
        ['other', 'извади тавата'],
      ]);
    });
  });
});
