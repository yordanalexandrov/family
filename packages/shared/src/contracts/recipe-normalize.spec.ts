import { describe, expect, it } from 'vitest';
import fixtureInput from './fixtures/recipe-normalize.input.json' with {
  type: 'json',
};
import partsInput from './fixtures/recipe-normalize.parts.input.json' with {
  type: 'json',
};
import partsFixture from './fixtures/recipe-normalize.parts.valid.json' with {
  type: 'json',
};
import fixture from './fixtures/recipe-normalize.valid.json' with {
  type: 'json',
};
import {
  type RecipeNormalizeInput,
  recipeImportParamsSchema,
  recipeNormalize,
} from './recipe-normalize.js';

/** A hand-written, realistic answer of `family-import` to the input fixture; tests clone it before changing anything. */
function validOutput() {
  // biome-ignore lint/suspicious/noExplicitAny: tests break the fixture on purpose
  return JSON.parse(JSON.stringify(fixture)) as any;
}

const INPUT = recipeNormalize.inputSchema.parse(fixtureInput);
const outputSchema = recipeNormalize.outputSchema(INPUT);

const CHICKEN = 'e0000000-0000-4000-8000-000000000001';
const FOREIGN = 'f0000000-0000-4000-8000-000000000099';

function issuePaths(output: unknown, schema = outputSchema): string[] {
  const result = schema.safeParse(output);
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.path.join('.'));
}

describe('recipeNormalize.inputSchema', () => {
  it('accepts pasted text with an optional source link and the whole registry', () => {
    const input: RecipeNormalizeInput = {
      source: { kind: 'text', text: 'Палачинки: брашно, мляко, яйца.' },
      ingredients: [{ id: CHICKEN, name: 'пилешко филе', unit: 'g' }],
    };

    expect(recipeNormalize.inputSchema.parse(input)).toEqual(input);
    expect(INPUT.source).toMatchObject({
      kind: 'text',
      url: 'https://blog.example/pile-s-oriz',
    });
  });

  it('accepts a page by its final URL with the JSON-LD recipe, the page text, or both', () => {
    const ingredients = [
      { id: CHICKEN, name: 'пилешко филе', unit: 'g' as const },
    ];
    for (const source of [
      {
        kind: 'page' as const,
        url: 'https://cafedelites.com/chicken-tikka',
        jsonLd: { '@type': 'Recipe', name: 'Chicken Tikka' },
      },
      {
        kind: 'page' as const,
        url: 'https://gladni.com/2024/07/tavche.html',
        text: 'Продукти: боб',
      },
    ]) {
      expect(
        recipeNormalize.inputSchema.parse({ source, ingredients }).source,
      ).toEqual(source);
    }
  });

  it('refuses a page with neither JSON-LD nor text', () => {
    expect(
      recipeNormalize.inputSchema.safeParse({
        source: { kind: 'page', url: 'https://example.com/r' },
        ingredients: [],
      }).success,
    ).toBe(false);
  });

  it('accepts a photo as a source of its own kind, the picture outside the JSON', () => {
    const input = { source: { kind: 'photo' }, ingredients: [] };

    expect(recipeNormalize.inputSchema.parse(input)).toEqual(input);
  });

  it('refuses an unknown kind of source', () => {
    expect(
      recipeNormalize.inputSchema.safeParse({
        source: { kind: 'video', url: 'https://example.com' },
        ingredients: [],
      }).success,
    ).toBe(false);
  });
});

describe('recipeNormalize.outputSchema', () => {
  it('accepts one normalized recipe whose lines are linked to the registry or propose a new product', () => {
    const parsed = outputSchema.parse(validOutput());

    expect(parsed.noResults).toBeNull();
    expect(parsed.recipe?.title).toBe('Пилешко филе с ориз на фурна');
    expect(parsed.recipe?.ingredients[0]).toEqual({
      ingredientId: CHICKEN,
      newProduct: null,
      quantity: 600,
      unit: 'g',
      note: 'пилешки гърди',
      component: null,
    });
    expect(parsed.recipe?.ingredients[3]?.newProduct).toEqual({
      name: 'сумак',
      unit: 'g',
      aisle: 'spices',
    });
  });

  it('reads nutritionPer100g: null from strict mode as no nutrition, and keeps a given one', () => {
    const output = validOutput();
    expect(outputSchema.parse(output).recipe).not.toHaveProperty(
      'nutritionPer100g',
    );

    output.recipe.nutritionPer100g = {
      kcal: 160,
      proteinG: 12,
      fatG: 5,
      carbsG: 17,
    };
    expect(outputSchema.parse(output).recipe?.nutritionPer100g).toEqual({
      kcal: 160,
      proteinG: 12,
      fatG: 5,
      carbsG: 17,
    });
  });

  it('keeps the preparation in its order, reading rack: null and minutesBefore: null from strict mode as absent', () => {
    const output = validOutput();
    output.recipe.preparation = [
      { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven', degrees: 180, fan: 'fan', rack: null },
      { kind: 'fridge', text: 'извади маслото', minutesBefore: null },
      { kind: 'pan', text: 'намажи тавата', minutesBefore: 15 },
    ];

    expect(outputSchema.parse(output).recipe?.preparation).toEqual([
      { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven', degrees: 180, fan: 'fan' },
      { kind: 'fridge', text: 'извади маслото' },
      { kind: 'pan', text: 'намажи тавата', minutesBefore: 15 },
    ]);

    output.recipe.preparation = [
      { kind: 'oven', degrees: 220, fan: 'conventional', rack: 'low' },
    ];
    expect(outputSchema.parse(output).recipe?.preparation).toEqual([
      { kind: 'oven', degrees: 220, fan: 'conventional', rack: 'low' },
    ]);
  });

  it('accepts a recipe without preparation as an empty list', () => {
    const output = validOutput();
    output.recipe.preparation = [];

    expect(outputSchema.parse(output).recipe?.preparation).toEqual([]);
  });

  it('refuses a recipe without the preparation field', () => {
    const output = validOutput();
    delete output.recipe.preparation;

    expect(issuePaths(output)).toEqual(['recipe.preparation']);
  });

  it('refuses a second oven, degrees outside 30–300 and an oven without its mode', () => {
    const output = validOutput();
    output.recipe.preparation = [
      { kind: 'oven', degrees: 180, fan: 'fan', rack: null },
      { kind: 'oven', degrees: 200, fan: 'fan', rack: null },
    ];
    expect(issuePaths(output)).toEqual(['recipe.preparation.1.kind']);

    output.recipe.preparation = [
      { kind: 'oven', degrees: 350, fan: 'fan', rack: null },
    ];
    expect(issuePaths(output)).toEqual(['recipe.preparation.0.degrees']);

    output.recipe.preparation = [{ kind: 'oven', degrees: 200, rack: null }];
    expect(issuePaths(output)).toEqual(['recipe.preparation.0.fan']);
  });

  it('refuses text over 60 characters, minutes over two days, an unknown kind and more than 8 items', () => {
    const output = validOutput();
    output.recipe.preparation = [
      { kind: 'marinate', text: 'м'.repeat(61), minutesBefore: null },
      { kind: 'soak', text: 'накисни боба', minutesBefore: 3000 },
      { kind: 'microwave', text: 'загрей', minutesBefore: null },
    ];
    expect(issuePaths(output)).toEqual([
      'recipe.preparation.0.text',
      'recipe.preparation.1.minutesBefore',
      'recipe.preparation.2.kind',
    ]);

    output.recipe.preparation = Array.from({ length: 9 }, () => ({
      kind: 'other',
      text: 'нещо',
      minutesBefore: null,
    }));
    expect(issuePaths(output)).toEqual(['recipe.preparation']);
  });

  it('accepts no recipe with the reason in noResults', () => {
    const output = {
      recipe: null,
      noResults: 'Текстът е статия за градинарство, не рецепта.',
    };

    expect(outputSchema.parse(output)).toEqual(output);
  });

  it('refuses an ingredientId that is not in the registry of the input', () => {
    const output = validOutput();
    output.recipe.ingredients[1].ingredientId = FOREIGN;

    expect(issuePaths(output)).toEqual(['recipe.ingredients.1.ingredientId']);
  });

  it('refuses a line with both ingredientId and newProduct, and one with neither', () => {
    const output = validOutput();
    output.recipe.ingredients[0].newProduct = {
      name: 'пилешко филе',
      unit: 'g',
      aisle: 'meat',
    };
    output.recipe.ingredients[2].ingredientId = null;

    expect(issuePaths(output)).toEqual([
      'recipe.ingredients.0',
      'recipe.ingredients.2',
    ]);
  });

  it('refuses a pinch with a quantity', () => {
    const output = validOutput();
    output.recipe.ingredients[4] = {
      ingredientId: 'e0000000-0000-4000-8000-000000000004',
      newProduct: null,
      quantity: 1,
      unit: 'pinch',
      note: null,
    };

    expect(issuePaths(output)).toEqual(['recipe.ingredients.4.quantity']);
  });

  it('refuses empty steps and no ingredients', () => {
    const output = validOutput();
    output.recipe.steps = [];
    output.recipe.ingredients = [];

    expect(issuePaths(output)).toEqual(['recipe.ingredients', 'recipe.steps']);
  });

  it('refuses a blank step', () => {
    const output = validOutput();
    output.recipe.steps[1].text = '  ';

    expect(issuePaths(output)).toEqual(['recipe.steps.1.text']);
  });

  it('gives each step the photo reference of the page the agent chose for it, or null', () => {
    const output = validOutput();
    output.recipe.steps[0].image = 's2';

    expect(outputSchema.parse(output).recipe?.steps).toEqual([
      {
        text: 'Нарежете пилето на хапки и го овкусете със сол и сумак.',
        image: 's2',
      },
      { text: 'Запечете го за 10 минути.', image: null },
      {
        text: 'Добавете ориза и чесъна, залейте с 2 чаши вода и печете още 30 минути на 200 градуса.',
        image: null,
      },
    ]);
  });

  it('keeps a reference the input does not have: the api leaves that step without a photo, the answer stands', () => {
    const output = validOutput();
    output.recipe.steps[1].image = 's99';

    expect(outputSchema.parse(output).recipe?.steps[1]?.image).toBe('s99');
  });

  it('refuses a new product with a unit that is not a base unit or an unknown aisle', () => {
    const output = validOutput();
    output.recipe.ingredients[3].newProduct = {
      name: 'сумак',
      unit: 'tsp',
      aisle: 'подправки',
    };

    expect(issuePaths(output)).toEqual([
      'recipe.ingredients.3.newProduct.unit',
      'recipe.ingredients.3.newProduct.aisle',
    ]);
  });

  it('refuses servings below 1 and a tag outside the list', () => {
    const output = validOutput();
    output.recipe.servings = 0;
    output.recipe.tags = ['dinner', 'vegan'];

    expect(issuePaths(output)).toEqual(['recipe.servings', 'recipe.tags.1']);
  });

  it('refuses a recipe together with noResults, and neither', () => {
    const both = validOutput();
    both.noResults = 'Няма рецепта.';
    expect(issuePaths(both)).toEqual(['noResults']);

    expect(issuePaths({ recipe: null, noResults: null })).toEqual(['recipe']);
  });
});

describe('recipeNormalize.outputSchema: components', () => {
  /** The fixture with its last two lines as „Песто · за 5 порции“ (GLOSSARY: Компонент). */
  function withPesto() {
    const output = validOutput();
    output.recipe.components = [{ name: 'Песто', servings: 5 }];
    output.recipe.ingredients.forEach(
      (line: { component: number | null }, index: number) => {
        line.component = index >= 4 ? 0 : null;
      },
    );
    return output;
  }

  it('reads an answer without components as a recipe without any, every line a main one', () => {
    const output = validOutput();
    delete output.recipe.components;
    for (const line of output.recipe.ingredients) {
      delete line.component;
    }

    const recipe = outputSchema.parse(output).recipe;

    expect(recipe?.components).toEqual([]);
    expect(recipe?.ingredients.map((line) => line.component)).toEqual(
      Array(6).fill(null),
    );
  });

  it('keeps a component with its servings and the index of its lines', () => {
    const recipe = outputSchema.parse(withPesto()).recipe;

    expect(recipe?.components).toEqual([{ name: 'Песто', servings: 5 }]);
    expect(recipe?.ingredients.map((line) => line.component)).toEqual([
      null,
      null,
      null,
      null,
      0,
      0,
    ]);
  });

  it('refuses a line whose component is not one of components', () => {
    const output = withPesto();
    output.recipe.ingredients[1].component = 1;

    expect(issuePaths(output)).toEqual(['recipe.ingredients.1.component']);
  });

  it('refuses a component without lines', () => {
    const output = withPesto();
    output.recipe.components.push({ name: 'Сос', servings: 2 });

    expect(issuePaths(output)).toEqual(['recipe.components.1']);
  });

  it('refuses more than 3 components', () => {
    const output = withPesto();
    output.recipe.components = [1, 2, 3, 4].map((n) => ({
      name: `Част ${n}`,
      servings: 2,
    }));
    output.recipe.ingredients.forEach(
      (line: { component: number | null }, index: number) => {
        line.component = index % 4;
      },
    );

    expect(issuePaths(output)).toEqual(['recipe.components']);
  });

  it('refuses a component for less than 1 serving and one without a name', () => {
    const output = withPesto();
    output.recipe.components[0].servings = 0;
    expect(issuePaths(output)).toEqual(['recipe.components.0.servings']);

    output.recipe.components[0] = { name: ' ', servings: 5 };
    expect(issuePaths(output)).toEqual(['recipe.components.0.name']);
  });

  it('asks for components and the component of every line in the response format', () => {
    const recipe = (
      recipeNormalize.responseFormat.schema as {
        properties: {
          recipe: { anyOf: { properties?: Record<string, never> }[] };
        };
      }
    ).properties.recipe.anyOf.find((option) => option.properties);
    // biome-ignore lint/suspicious/noExplicitAny: walking a JSON Schema
    const properties = recipe?.properties as any;

    expect(properties.components.items.required.sort()).toEqual([
      'name',
      'servings',
    ]);
    expect(properties.ingredients.items.required).toContain('component');
  });
});

describe('recipeNormalize.outputSchema: kind, yield and tips', () => {
  it('keeps the kind of the recipe and the yield and tips of the source', () => {
    const output = validOutput();
    Object.assign(output.recipe, {
      kind: 'sauce',
      yieldText: 'около 300 мл',
      tips: 'До 4 дни в хладилник.\nСтава и за салата.',
    });

    expect(outputSchema.parse(output).recipe).toMatchObject({
      kind: 'sauce',
      yieldText: 'около 300 мл',
      tips: 'До 4 дни в хладилник.\nСтава и за салата.',
    });
  });

  it('takes null for a source without yield and tips', () => {
    expect(outputSchema.parse(validOutput()).recipe).toMatchObject({
      kind: 'dish',
      yieldText: null,
      tips: null,
    });
  });

  it('refuses an unknown kind, and an answer without the three fields', () => {
    const output = validOutput();
    output.recipe.kind = 'dressing';
    expect(issuePaths(output)).toEqual(['recipe.kind']);

    delete output.recipe.kind;
    delete output.recipe.yieldText;
    delete output.recipe.tips;
    expect(issuePaths(output).sort()).toEqual([
      'recipe.kind',
      'recipe.tips',
      'recipe.yieldText',
    ]);
  });

  it('refuses a yield over 60 characters and tips over 500', () => {
    const output = validOutput();
    output.recipe.yieldText = 'м'.repeat(60);
    output.recipe.tips = 'м'.repeat(500);
    expect(issuePaths(output)).toEqual([]);

    output.recipe.yieldText = 'м'.repeat(61);
    output.recipe.tips = 'м'.repeat(501);
    expect(issuePaths(output).sort()).toEqual([
      'recipe.tips',
      'recipe.yieldText',
    ]);
  });
});

describe('recipeNormalize.outputSchema: separated parts', () => {
  const partsSchema = recipeNormalize.outputSchema(
    recipeNormalize.inputSchema.parse(partsInput),
  );

  /** The recorded answer whose chimichurri is a part; tests clone it before changing anything. */
  function withChimichurri() {
    // biome-ignore lint/suspicious/noExplicitAny: tests break the fixture on purpose
    return JSON.parse(JSON.stringify(partsFixture)) as any;
  }

  it('keeps a separated part as a whole recipe of its own', () => {
    const output = withChimichurri();
    output.recipe.parts[0].preparation = [
      { kind: 'fridge', text: 'извади магданоза', minutesBefore: null },
    ];

    const part = partsSchema.parse(output).recipe?.parts[0];

    expect(part).toMatchObject({
      title: 'Чимичури',
      kind: 'sauce',
      servings: 4,
      yieldText: 'около 250 мл',
      tips: 'Пази се до 4 дни в хладилник.',
      prepMinutes: null,
      preparation: [{ kind: 'fridge', text: 'извади магданоза' }],
    });
    expect(part?.preparation[0]).not.toHaveProperty('minutesBefore');
    expect(part?.ingredients).toHaveLength(6);
    expect(part?.steps).toHaveLength(2);
  });

  it('reads an answer without parts as a recipe with none', () => {
    const output = validOutput();
    delete output.recipe.parts;

    expect(outputSchema.parse(output).recipe?.parts).toEqual([]);
  });

  it('refuses a part that is a dish, and more than 5 parts', () => {
    const output = withChimichurri();
    output.recipe.parts[0].kind = 'dish';
    expect(issuePaths(output, partsSchema)).toEqual(['recipe.parts.0.kind']);

    const [part] = withChimichurri().recipe.parts;
    output.recipe.parts = Array.from({ length: 5 }, () => part);
    expect(issuePaths(output, partsSchema)).toEqual([]);
    output.recipe.parts.push(part);
    expect(issuePaths(output, partsSchema)).toEqual(['recipe.parts']);
  });

  it('refuses a part without products, without steps or without a title', () => {
    const output = withChimichurri();
    Object.assign(output.recipe.parts[0], {
      title: ' ',
      ingredients: [],
      steps: [],
    });

    expect(issuePaths(output, partsSchema).sort()).toEqual([
      'recipe.parts.0.ingredients',
      'recipe.parts.0.steps',
      'recipe.parts.0.title',
    ]);
  });

  it('holds the lines of a part to the rules of the main lines', () => {
    const output = withChimichurri();
    const { ingredients } = output.recipe.parts[0];
    ingredients[1].newProduct = {
      name: 'чесън',
      unit: 'pcs',
      aisle: 'produce',
    };
    ingredients[5].quantity = 1;
    expect(issuePaths(output, partsSchema)).toEqual([
      'recipe.parts.0.ingredients.1',
      'recipe.parts.0.ingredients.5.quantity',
    ]);

    const foreign = withChimichurri();
    foreign.recipe.parts[0].ingredients[0].ingredientId = FOREIGN;
    expect(issuePaths(foreign, partsSchema)).toEqual([
      'recipe.parts.0.ingredients.0.ingredientId',
    ]);
  });

  it('refuses a step photo given twice, in the recipe, in a part or across them', () => {
    const output = withChimichurri();
    output.recipe.steps[0].image = 's1';
    output.recipe.steps[1].image = 's2';
    output.recipe.parts[0].steps[0].image = 's3';
    expect(issuePaths(output, partsSchema)).toEqual([]);

    output.recipe.steps[2].image = 's2';
    output.recipe.parts[0].steps[0].image = 's1';
    expect(issuePaths(output, partsSchema)).toEqual([
      'recipe.steps.2.image',
      'recipe.parts.0.steps.0.image',
    ]);
  });
});

describe('recipeNormalize.responseFormat', () => {
  it('is a strict JSON Schema: every object closed and every property required', () => {
    const { schema } = recipeNormalize.responseFormat;

    function check(node: unknown): void {
      if (Array.isArray(node)) {
        node.forEach(check);
        return;
      }
      if (typeof node !== 'object' || node === null) {
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.type === 'object' && record.properties) {
        expect(record.additionalProperties).toBe(false);
        expect([...(record.required as string[])].sort()).toEqual(
          Object.keys(record.properties as object).sort(),
        );
      }
      Object.values(record).forEach(check);
    }

    check(schema);
    expect(recipeNormalize.responseFormat.name).toBe('recipe_normalize');
  });
});

describe('recipeImportParamsSchema', () => {
  it('accepts a link, with force to import it again', () => {
    expect(
      recipeImportParamsSchema.parse({
        kind: 'url',
        url: 'https://bonapeti.bg/recepti/tikvenik2/',
      }),
    ).toEqual({ kind: 'url', url: 'https://bonapeti.bg/recepti/tikvenik2/' });
    expect(
      recipeImportParamsSchema.parse({
        kind: 'url',
        url: 'https://bonapeti.bg/r',
        force: true,
      }),
    ).toEqual({ kind: 'url', url: 'https://bonapeti.bg/r', force: true });
  });

  it('refuses a link that is not http(s)', () => {
    for (const url of [
      'ftp://example.com/r',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'бла',
    ]) {
      expect(
        recipeImportParamsSchema.safeParse({ kind: 'url', url }).success,
        url,
      ).toBe(false);
    }
  });

  it('accepts pasted text with an optional link, trimmed', () => {
    expect(
      recipeImportParamsSchema.parse({
        kind: 'text',
        text: '  Палачинки  ',
        url: 'https://blog.example/palachinki',
      }),
    ).toEqual({
      kind: 'text',
      text: 'Палачинки',
      url: 'https://blog.example/palachinki',
    });
  });

  it('accepts the stored photos of a source by their ids, 1 to 8 of them, in their order', () => {
    const photos = [
      'a0000000-0000-4000-8000-000000000002',
      'a0000000-0000-4000-8000-000000000001',
    ];
    expect(recipeImportParamsSchema.parse({ kind: 'photo', photos })).toEqual({
      kind: 'photo',
      photos,
    });
    const nine = Array.from(
      { length: 9 },
      (_, i) => `a0000000-0000-4000-8000-00000000000${i}`,
    );
    for (const ids of [[], nine, ['снимка']]) {
      expect(
        recipeImportParamsSchema.safeParse({ kind: 'photo', photos: ids })
          .success,
        ids.join(),
      ).toBe(false);
    }
    expect(
      recipeImportParamsSchema.safeParse({
        kind: 'photo',
        photos: nine.slice(1),
      }).success,
    ).toBe(true);
  });

  it('refuses empty text, text over 20 000 characters and a link that is not a URL', () => {
    expect(
      recipeImportParamsSchema.safeParse({ kind: 'text', text: '   ' }).success,
    ).toBe(false);
    expect(
      recipeImportParamsSchema.safeParse({
        kind: 'text',
        text: 'а'.repeat(20_001),
      }).success,
    ).toBe(false);
    expect(
      recipeImportParamsSchema.safeParse({
        kind: 'text',
        text: 'а'.repeat(20_000),
      }).success,
    ).toBe(true);
    expect(
      recipeImportParamsSchema.safeParse({
        kind: 'text',
        text: 'Палачинки',
        url: 'блог на баба',
      }).success,
    ).toBe(false);
  });
});
