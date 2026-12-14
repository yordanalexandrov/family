import { describe, expect, it } from 'vitest';
import fixture from './fixtures/recipe-suggest.valid.json' with {
  type: 'json',
};
import { type RecipeSuggestInput, recipeSuggest } from './recipe-suggest.js';

/** A real answer of `family-recipe`, recorded by `suggest:smoke` for {@link INPUT}; tests clone it before changing anything. */
function validOutput() {
  // biome-ignore lint/suspicious/noExplicitAny: tests break the fixture on purpose
  return JSON.parse(JSON.stringify(fixture)) as any;
}

const INPUT: RecipeSuggestInput = {
  slots: ['dinner'],
  hint: 'нещо в air fryer',
  existingRecipeTitles: [],
  ingredientNames: ['сол'],
  appliances: [
    { name: 'air fryer', description: 'Cosori CAF-R121-KEU' },
    { name: 'sous vide', description: null },
  ],
};

/** What the OpenClaw client checks an answer with, for the input of the fixture. */
const outputSchema = recipeSuggest.outputSchema(INPUT);

function issuePaths(output: unknown): string[] {
  const result = outputSchema.safeParse(output);
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.path.join('.'));
}

describe('recipeSuggest.outputSchema', () => {
  it('accepts three normalized suggestions in Bulgarian', () => {
    const output = validOutput();

    expect(outputSchema.parse(output)).toEqual(output);
  });

  it('rejects only two suggestions', () => {
    const output = validOutput();
    output.suggestions = output.suggestions.slice(0, 2);

    expect(issuePaths(output)).toEqual(['suggestions']);
  });

  it('rejects six suggestions', () => {
    const output = validOutput();
    output.suggestions = [...output.suggestions, ...output.suggestions];

    expect(issuePaths(output)).toEqual(['suggestions']);
  });

  it('accepts no suggestions with the reason in noResults', () => {
    const output = {
      suggestions: [],
      noResults:
        'Не намерих рецепти с риба за закуска в сайтовете, които отворих.',
    };

    expect(outputSchema.parse(output)).toEqual(output);
  });

  it('rejects suggestions together with noResults', () => {
    const output = validOutput();
    output.noResults = 'Няма достатъчно рецепти.';

    expect(issuePaths(output)).toEqual(['noResults']);
  });

  it('rejects no suggestions without noResults', () => {
    expect(issuePaths({ suggestions: [], noResults: null })).toEqual([
      'suggestions',
    ]);
  });

  it('rejects one or two suggestions, with or without noResults', () => {
    const output = validOutput();
    output.suggestions = output.suggestions.slice(0, 1);
    expect(issuePaths(output)).toEqual(['suggestions']);

    output.noResults = 'Намерих само една.';
    expect(issuePaths(output)).toEqual(['noResults']);
  });

  it('rejects a blank noResults', () => {
    expect(issuePaths({ suggestions: [], noResults: '  ' })).toEqual([
      'noResults',
    ]);
  });

  it('rejects two suggestions from the same page', () => {
    const output = validOutput();
    // Same page: other case of the host, `www.`, a trailing slash, query and fragment.
    output.suggestions[2].sourceUrl = `${output.suggestions[0].sourceUrl.replace(
      /^https:\/\/(?:www\.)?([^/]+)/,
      (_: string, host: string) => `https://www.${host.toUpperCase()}`,
    )}/?utm_source=x#steps`;

    expect(issuePaths(output)).toEqual(['suggestions.2.sourceUrl']);
  });

  it('rejects more than two suggestions from the same site', () => {
    const output = validOutput();
    output.suggestions = output.suggestions.map(
      (suggestion: { sourceUrl: string }, index: number) => ({
        ...suggestion,
        sourceUrl: `https://www.edin-sait.example/recepta-${index}`,
      }),
    );

    expect(issuePaths(output)).toEqual(['suggestions.2.sourceUrl']);
  });

  it('accepts two suggestions from the same site', () => {
    const output = validOutput();
    output.suggestions[1].sourceUrl = output.suggestions[0].sourceUrl.replace(
      /[^/]+$/,
      'druga-recepta',
    );

    expect(issuePaths(output)).toEqual([]);
  });

  it('rejects a placeholder suggestion with one ingredient and one step', () => {
    const output = validOutput();
    output.suggestions[1].ingredients = output.suggestions[1].ingredients.slice(
      0,
      1,
    );
    output.suggestions[1].steps = [
      'Приготви пилето с ориз според указанията на източника.',
    ];

    expect(issuePaths(output)).toEqual([
      'suggestions.1.ingredients',
      'suggestions.1.steps',
    ]);
  });

  it('rejects a suggestion without a source URL', () => {
    const output = validOutput();
    delete output.suggestions[1].sourceUrl;

    expect(issuePaths(output)).toEqual(['suggestions.1.sourceUrl']);
  });

  it('rejects a source that is not a URL', () => {
    const output = validOutput();
    output.suggestions[0].sourceUrl = 'рецепта от баба';

    expect(issuePaths(output)).toEqual(['suggestions.0.sourceUrl']);
  });

  it('rejects a unit outside the fixed list', () => {
    const output = validOutput();
    output.suggestions[2].ingredients[0].unit = 'cup';

    expect(issuePaths(output)).toEqual(['suggestions.2.ingredients.0.unit']);
  });

  it('rejects a pinch with a quantity', () => {
    const output = validOutput();
    output.suggestions[0].ingredients[1] = {
      ...output.suggestions[0].ingredients[1],
      unit: 'pinch',
      quantity: 1,
    };

    expect(issuePaths(output)).toEqual([
      'suggestions.0.ingredients.1.quantity',
    ]);
  });
});

describe('recipeSuggest.outputSchema: preparation', () => {
  it('keeps the preparation of each suggestion in its order, reading rack: null and minutesBefore: null from strict mode as absent', () => {
    const output = validOutput();
    output.suggestions[0].preparation = [
      { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven', degrees: 180, fan: 'fan', rack: null },
      { kind: 'fridge', text: 'извади маслото', minutesBefore: null },
    ];
    output.suggestions[1].preparation = [
      { kind: 'oven', degrees: 220, fan: 'conventional', rack: 'low' },
    ];

    const [first, second, third] = outputSchema.parse(output).suggestions;

    expect(first?.preparation).toEqual([
      { kind: 'soak', text: 'накисни боба', minutesBefore: 720 },
      { kind: 'oven', degrees: 180, fan: 'fan' },
      { kind: 'fridge', text: 'извади маслото' },
    ]);
    expect(second?.preparation).toEqual([
      { kind: 'oven', degrees: 220, fan: 'conventional', rack: 'low' },
    ]);
    expect(third?.preparation).toEqual([]);
  });

  it('refuses a suggestion without the preparation field', () => {
    const output = validOutput();
    delete output.suggestions[1].preparation;

    expect(issuePaths(output)).toEqual(['suggestions.1.preparation']);
  });

  it('refuses a second oven, degrees outside 30–300, text over 60 characters and an unknown kind', () => {
    const output = validOutput();
    output.suggestions[0].preparation = [
      { kind: 'oven', degrees: 180, fan: 'fan', rack: null },
      { kind: 'oven', degrees: 200, fan: 'fan', rack: null },
    ];
    output.suggestions[1].preparation = [
      { kind: 'oven', degrees: 350, fan: 'conventional', rack: null },
    ];
    output.suggestions[2].preparation = [
      { kind: 'marinate', text: 'м'.repeat(61), minutesBefore: null },
      { kind: 'microwave', text: 'загрей', minutesBefore: null },
    ];

    expect(issuePaths(output)).toEqual([
      'suggestions.0.preparation.1.kind',
      'suggestions.1.preparation.0.degrees',
      'suggestions.2.preparation.0.text',
      'suggestions.2.preparation.1.kind',
    ]);
  });
});

describe('recipeSuggest.outputSchema: appliance', () => {
  it('accepts a suggestion for one of the appliances of the input, by its exact name', () => {
    const output = validOutput();
    output.suggestions[0].appliance = 'air fryer';
    delete output.suggestions[1].appliance;

    expect(outputSchema.parse(output)).toEqual(output);
  });

  it('reads appliance: null, as strict mode sends it, as no appliance', () => {
    const output = validOutput();
    output.suggestions[0].appliance = null;

    expect(outputSchema.parse(output).suggestions[0]).not.toHaveProperty(
      'appliance',
    );
  });

  it.each([
    'тенджера под налягане',
    'air fryer (Cosori CAF-R121-KEU)',
    'Cosori CAF-R121-KEU',
    'Air Fryer',
  ])(
    'rejects „%s“, which is not a name of the input, and gives the names',
    (appliance) => {
      const output = validOutput();
      output.suggestions[2].appliance = appliance;

      const result = outputSchema.safeParse(output);

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(
        ['suggestions.2.appliance'],
      );
      expect(result.error?.issues[0]?.message).toContain(
        '„air fryer“, „sous vide“',
      );
    },
  );

  it('rejects any appliance when the household has none enabled', () => {
    const output = validOutput();
    output.suggestions = output.suggestions.map(
      ({ appliance: _none, ...suggestion }: { appliance?: string }) =>
        suggestion,
    );
    output.suggestions[0].appliance = 'sous vide';

    const result = recipeSuggest
      .outputSchema({ ...INPUT, appliances: [] })
      .safeParse(output);

    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'suggestions.0.appliance',
    ]);
  });
});

describe('recipeSuggest.outputSchema: components', () => {
  /** The fixture with the last two lines of the first suggestion as „Песто · за 5 порции“ (GLOSSARY: Компонент). */
  function withPesto() {
    const output = validOutput();
    const [first] = output.suggestions;
    first.components = [{ name: 'Песто', servings: 5 }];
    const last = first.ingredients.length - 2;
    first.ingredients.forEach(
      (line: { component: number | null }, index: number) => {
        line.component = index >= last ? 0 : null;
      },
    );
    return output;
  }

  it('reads a suggestion without components as one without any, every line a main one', () => {
    const output = validOutput();
    for (const suggestion of output.suggestions) {
      delete suggestion.components;
      for (const line of suggestion.ingredients) {
        delete line.component;
      }
    }

    const [first] = outputSchema.parse(output).suggestions;

    expect(first?.components).toEqual([]);
    expect(first?.ingredients.every((line) => line.component === null)).toBe(
      true,
    );
  });

  it('keeps a component with its servings and the index of its lines', () => {
    const [first] = outputSchema.parse(withPesto()).suggestions;

    expect(first?.components).toEqual([{ name: 'Песто', servings: 5 }]);
    expect(first?.ingredients.slice(-3).map((line) => line.component)).toEqual([
      null,
      0,
      0,
    ]);
  });

  it('refuses a line whose component is not one of components', () => {
    const output = withPesto();
    output.suggestions[0].ingredients[0].component = 2;

    expect(issuePaths(output)).toEqual([
      'suggestions.0.ingredients.0.component',
    ]);
  });

  it('refuses a component without lines', () => {
    const output = withPesto();
    output.suggestions[0].components.push({ name: 'Сос', servings: 2 });

    expect(issuePaths(output)).toEqual(['suggestions.0.components.1']);
  });

  it('refuses more than 3 components', () => {
    const output = withPesto();
    const [first] = output.suggestions;
    first.components = [1, 2, 3, 4].map((n) => ({
      name: `Част ${n}`,
      servings: 2,
    }));
    first.ingredients.forEach(
      (line: { component: number | null }, index: number) => {
        line.component = index % 4;
      },
    );

    expect(issuePaths(output)).toEqual(['suggestions.0.components']);
  });

  it('refuses a component for less than 1 serving', () => {
    const output = withPesto();
    output.suggestions[0].components[0].servings = 0;

    expect(issuePaths(output)).toEqual(['suggestions.0.components.0.servings']);
  });

  it('asks for components and the component of every line in the response format', () => {
    // biome-ignore lint/suspicious/noExplicitAny: walking a JSON Schema
    const schema = recipeSuggest.responseFormat.schema as any;
    const suggestion = schema.properties.suggestions.items;

    expect(suggestion.required).toContain('components');
    expect(suggestion.properties.components.items.required.sort()).toEqual([
      'name',
      'servings',
    ]);
    expect(suggestion.properties.ingredients.items.required).toContain(
      'component',
    );
  });
});

describe('recipeSuggest.inputSchema', () => {
  const input = {
    slots: ['lunch', 'dinner'],
    times: ['0-15', '30-45'],
    tags: ['quick'],
    hint: 'нещо с риба',
    existingRecipeTitles: ['Леща яхния'],
    ingredientNames: ['леща', 'сьомга'],
    appliances: [
      { name: 'air fryer', description: 'Cosori CAF-R121-KEU' },
      { name: 'sous vide', description: null },
    ],
  };

  it('accepts the client request together with the registry context added by the API', () => {
    expect(recipeSuggest.inputSchema.parse(input)).toEqual(input);
  });

  it('accepts a request with only one slot', () => {
    const minimal = {
      slots: ['lunch'],
      existingRecipeTitles: [],
      ingredientNames: [],
      appliances: [],
    };

    expect(recipeSuggest.inputSchema.parse(minimal)).toEqual(minimal);
  });

  it('rejects an input without the household appliances', () => {
    const { appliances: _none, ...withoutAppliances } = input;

    expect(recipeSuggest.inputSchema.safeParse(withoutAppliances).success).toBe(
      false,
    );
  });

  it('rejects a hint longer than 200 characters', () => {
    expect(
      recipeSuggest.inputSchema.safeParse({ ...input, hint: 'р'.repeat(201) })
        .success,
    ).toBe(false);
  });

  it('rejects a slot that is not a meal (quick is a tag only)', () => {
    expect(
      recipeSuggest.inputSchema.safeParse({ ...input, slots: ['quick'] })
        .success,
    ).toBe(false);
  });

  it('rejects a request without a slot', () => {
    expect(
      recipeSuggest.inputSchema.safeParse({ ...input, slots: [] }).success,
    ).toBe(false);
  });

  it('rejects a time that is not one of the intervals', () => {
    expect(
      recipeSuggest.inputSchema.safeParse({ ...input, times: ['10-20'] })
        .success,
    ).toBe(false);
  });
});

describe('recipeSuggest.responseFormat', () => {
  it('is named recipe_suggest', () => {
    expect(recipeSuggest.responseFormat.name).toBe('recipe_suggest');
  });

  it('describes up to 5 suggestions with the required fields for response_format', () => {
    const schema = recipeSuggest.responseFormat.schema as unknown as {
      properties: {
        suggestions: {
          minItems: number;
          maxItems: number;
          items: { required: string[]; properties: Record<string, unknown> };
        };
      };
    };
    const suggestions = schema.properties.suggestions;

    // 0 for an answer with noResults; 3–5 otherwise is checked by the Zod contract.
    expect(suggestions.minItems).toBe(0);
    expect(suggestions.maxItems).toBe(5);
    expect(suggestions.items.required).toEqual(
      expect.arrayContaining([
        'title',
        'sourceUrl',
        'why',
        'prepMinutes',
        'servings',
        'tags',
        'ingredients',
        'steps',
        'preparation',
      ]),
    );
  });

  it('is accepted by strict structured outputs: every object closed, every property required', () => {
    // OpenAI-style `strict: true`: optional fields are nullable instead, and only these string formats exist.
    const formats = new Set([
      'date-time',
      'time',
      'date',
      'duration',
      'email',
      'hostname',
      'ipv4',
      'ipv6',
      'uuid',
    ]);
    const problems: string[] = [];
    function walk(node: unknown, path: string): void {
      if (Array.isArray(node)) {
        for (const [index, item] of node.entries()) {
          walk(item, `${path}[${index}]`);
        }
        return;
      }
      if (typeof node !== 'object' || node === null) {
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.type === 'object') {
        const keys = Object.keys(
          (record.properties ?? {}) as Record<string, unknown>,
        ).sort();
        if (record.additionalProperties !== false) {
          problems.push(`${path}: additionalProperties is not false`);
        }
        if (
          JSON.stringify([...((record.required ?? []) as string[])].sort()) !==
          JSON.stringify(keys)
        ) {
          problems.push(`${path}: not every property is required`);
        }
      }
      if (typeof record.format === 'string' && !formats.has(record.format)) {
        problems.push(`${path}: format ${record.format} is not supported`);
      }
      for (const [key, value] of Object.entries(record)) {
        walk(value, `${path}.${key}`);
      }
    }

    walk(recipeSuggest.responseFormat.schema, '$');

    expect(problems).toEqual([]);
  });

  it('asks for noResults as a string or null', () => {
    const schema = recipeSuggest.responseFormat.schema as unknown as {
      required: string[];
      properties: { noResults: unknown };
    };

    expect(schema.required).toContain('noResults');
    expect(schema.properties.noResults).toEqual({ type: ['string', 'null'] });
  });

  it('asks for appliance as a string or null', () => {
    const schema = recipeSuggest.responseFormat.schema as unknown as {
      properties: {
        suggestions: { items: { properties: { appliance: unknown } } };
      };
    };

    expect(schema.properties.suggestions.items.properties.appliance).toEqual({
      type: ['string', 'null'],
    });
  });

  it('asks for nutritionPer100g as an object or null', () => {
    const schema = recipeSuggest.responseFormat.schema as unknown as {
      properties: {
        suggestions: {
          items: { properties: { nutritionPer100g: { anyOf: unknown[] } } };
        };
      };
    };

    expect(
      schema.properties.suggestions.items.properties.nutritionPer100g.anyOf,
    ).toEqual([expect.objectContaining({ type: 'object' }), { type: 'null' }]);
  });
});

describe('recipeSuggest.outputSchema under strict mode', () => {
  it('reads nutritionPer100g: null, as strict mode sends it, as no nutrition', () => {
    const output = validOutput();
    output.suggestions[0].nutritionPer100g = null;

    const parsed = outputSchema.parse(output);

    expect(parsed.suggestions[0]).not.toHaveProperty('nutritionPer100g');
    expect(parsed.suggestions[1]).toEqual(output.suggestions[1]);
  });

  it('still accepts nutrition left out and refuses what the contract refuses', () => {
    const output = validOutput();
    delete output.suggestions[0].nutritionPer100g;
    expect(outputSchema.parse(output)).toEqual(output);

    output.suggestions[1].sourceUrl = 'не е линк';
    expect(outputSchema.safeParse(output).success).toBe(false);
  });
});

describe('recipeSuggest.inputSchema: a request from a meal', () => {
  const meal = {
    date: '2026-11-04',
    slot: 'dinner',
    current: { title: 'Пиле с ориз на фурна' },
    thread: [
      {
        author: 'Поли',
        kind: 'comment',
        body: 'Пак пиле? По-добре нещо без месо.',
      },
    ],
  };

  it('accepts a request from a meal with its thread', () => {
    expect(recipeSuggest.inputSchema.parse({ ...INPUT, meal })).toEqual({
      ...INPUT,
      meal,
    });
  });

  it('rejects a meal without its thread', () => {
    const { thread: _, ...withoutThread } = meal;

    expect(
      recipeSuggest.inputSchema.safeParse({ ...INPUT, meal: withoutThread })
        .success,
    ).toBe(false);
  });
});
