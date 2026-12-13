import { describe, expect, it } from 'vitest';
import {
  linesByComponent,
  withoutSameServingsComponents,
} from './component.js';

describe('linesByComponent', () => {
  it('splits the lines into the main ones and each component’s, in their order', () => {
    const lines = [
      { name: 'ориз', component: null },
      { name: 'босилек', component: 0 },
      { name: 'брашно', component: 1 },
      { name: 'масло' },
      { name: 'зехтин', component: 0 },
    ];

    expect(linesByComponent(lines, 2, (line) => line.component)).toEqual({
      main: [lines[0], lines[3]],
      components: [[lines[1], lines[4]], [lines[2]]],
    });
  });

  it('a line of a component that is not there is a main one; a component without lines has none', () => {
    const lines = [{ component: 3 }, { component: -1 }];

    expect(linesByComponent(lines, 1, (line) => line.component)).toEqual({
      main: lines,
      components: [[]],
    });
  });
});

describe('withoutSameServingsComponents', () => {
  it('a component for the recipe’s own servings goes, its lines become main ones, the others keep their lines', () => {
    const recipe = {
      servings: 2,
      components: [
        { name: 'Плънка', servings: 2 },
        { name: 'Тесто', servings: 4 },
      ],
      ingredients: [
        { name: 'моцарела', component: 0 },
        { name: 'брашно', component: 1 },
        { name: 'зехтин', component: null },
      ],
    };

    expect(withoutSameServingsComponents(recipe)).toEqual({
      servings: 2,
      components: [{ name: 'Тесто', servings: 4 }],
      ingredients: [
        { name: 'моцарела', component: null },
        { name: 'брашно', component: 0 },
        { name: 'зехтин', component: null },
      ],
    });
  });

  it('a recipe whose components are all for other servings stays the same', () => {
    const recipe = {
      servings: 1,
      components: [{ name: 'Тесто', servings: 4 }],
      ingredients: [{ component: 0 }],
    };

    expect(withoutSameServingsComponents(recipe)).toBe(recipe);
  });
});
