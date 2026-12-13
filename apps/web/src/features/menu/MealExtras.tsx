import {
  EXTRA_BATCHES_MAX,
  extraBatches,
  MEAL_EXTRAS_MAX,
  type Meal,
  type MealExtra,
  type PutMealExtra,
  totalServings,
} from '@family/shared';
import { formatBatches } from '../../lib/format';
import { LinkedRecipeBadges } from '../recipes/LinkedRecipeBadges';
import type { MealExtraChange } from './queries';

/**
 * Под-изгледът „Към ястието“ в листа на ястието (GLOSSARY: Допълнение към ястие, ADR-0019): всяко допълнение с вида
 * му, − / + дози само за заготовка, „Вече е направено“ и „Махни“, а под тях „Добави“ (`onAdd`), докато станат
 * `MEAL_EXTRAS_MAX`; все за този ден. С `readOnly` само се чете.
 */
export function MealExtras({
  meal,
  readOnly,
  onChange,
  onAdd,
}: {
  meal: Meal;
  readOnly: boolean;
  onChange: (change: MealExtraChange) => void;
  onAdd: () => void;
}) {
  return (
    <>
      {meal.extras.length === 0 ? (
        <p className="meal-extras__note">Няма нищо към ястието.</p>
      ) : (
        <ExtrasList meal={meal} readOnly={readOnly} onChange={onChange} />
      )}
      {!readOnly &&
        (meal.extras.length < MEAL_EXTRAS_MAX ? (
          <button
            type="button"
            className="button button--quiet meal-extras__add"
            onClick={onAdd}
          >
            Добави
          </button>
        ) : (
          <p className="meal-extras__note">
            Към ястието има {MEAL_EXTRAS_MAX} допълнения, повече не се събират.
          </p>
        ))}
    </>
  );
}

function ExtrasList({
  meal,
  readOnly,
  onChange,
}: {
  meal: Meal;
  readOnly: boolean;
  onChange: (change: MealExtraChange) => void;
}) {
  return (
    <ul className="meal-extras">
      {meal.extras.map((extra) => (
        <li key={extra.recipeId} className="meal-extra">
          <div className="meal-extra__head">
            <span className="meal-extra__title">{extra.title}</span>
            <LinkedRecipeBadges recipe={extra} />
          </div>
          {readOnly ? (
            <ExtraFacts extra={extra} />
          ) : (
            <ExtraControls
              extra={extra}
              mealServings={totalServings(meal.servings)}
              onChange={(values) =>
                onChange({
                  type: 'edit',
                  meal,
                  recipeId: extra.recipeId,
                  values,
                })
              }
              onRemove={() =>
                onChange({ type: 'remove', meal, recipeId: extra.recipeId })
              }
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Дозите и „Вече е направено“ само за четене; гарнитура, която не е готова, няма какво да каже. */
function ExtraFacts({ extra }: { extra: MealExtra }) {
  if (!extra.batches && !extra.ready) {
    return null;
  }
  return (
    <div className="meal-extra__facts">
      {extra.batches && <span>{formatBatches(extra.batches.count)}</span>}
      {extra.ready && (
        <span className="meal-extra__done">
          <span aria-hidden="true">✓ </span>
          <span>Вече е направено</span>
        </span>
      )}
    </div>
  );
}

function ExtraControls({
  extra,
  mealServings,
  onChange,
  onRemove,
}: {
  extra: MealExtra;
  mealServings: number;
  onChange: (values: PutMealExtra) => void;
  onRemove: () => void;
}) {
  return (
    <div className="meal-extra__controls">
      {extra.batches && (
        <BatchStepper
          title={extra.title}
          count={extra.batches.count}
          computed={extraBatches(extra, null, mealServings)?.count ?? 0}
          onChange={(batches) => onChange({ batches })}
        />
      )}
      <label className="meal-extra__ready">
        <input
          type="checkbox"
          checked={extra.ready}
          onChange={(event) => onChange({ ready: event.target.checked })}
        />
        <span>
          Вече е направено
          <span className="visually-hidden">: {extra.title}</span>
        </span>
      </label>
      <button
        type="button"
        className="meal-extra__remove"
        aria-label={`Махни ${extra.title}`}
        onClick={onRemove}
      >
        Махни
      </button>
    </div>
  );
}

/**
 * − / + за дозите (GLOSSARY: Доза), 1 до `EXTRA_BATCHES_MAX`. Стигне ли се до `computed`, колкото се смята за порциите
 * на ястието, изборът се маха (`null`) и дозите пак следват порциите. Сметнатите може да са 0 или над 9.
 */
function BatchStepper({
  title,
  count,
  computed,
  onChange,
}: {
  title: string;
  count: number;
  computed: number;
  onChange: (batches: number | null) => void;
}) {
  function choose(next: number) {
    const batches = Math.min(Math.max(next, 1), EXTRA_BATCHES_MAX);
    onChange(batches === computed ? null : batches);
  }

  return (
    <div className="meal-extra__batches">
      <button
        type="button"
        className="servings__step"
        aria-label={`По-малко дози: ${title}`}
        disabled={count <= 1}
        onClick={() => choose(count - 1)}
      >
        −
      </button>
      <output className="meal-extra__count">{formatBatches(count)}</output>
      <button
        type="button"
        className="servings__step"
        aria-label={`Повече дози: ${title}`}
        disabled={count >= EXTRA_BATCHES_MAX}
        onClick={() => choose(count + 1)}
      >
        +
      </button>
    </div>
  );
}
