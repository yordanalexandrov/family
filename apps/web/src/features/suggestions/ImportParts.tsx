import type { Ingredient } from '@family/shared';
import { useId, useState } from 'react';
import { Sheet } from '../../components/Sheet';
import { formatServings } from '../../lib/format';
import { formatMinutes } from '../recipes/format';
import { KindBadge } from '../recipes/KindBadge';
import { LinkedRecipePicker } from '../recipes/LinkedRecipePicker';
import { RecipeForm } from '../recipes/RecipeForm';
import {
  ingredientLineName,
  type RecipeFormValues,
} from '../recipes/recipe-form-values';
import { DuplicateWarning } from './DuplicateWarning';
import { type CheckedPart, type PartReview, partTitle } from './part-review';

interface ImportPartsProps {
  parts: readonly CheckedPart[];
  /** „Върви с“ и частите заедно са над лимита: какво да се направи. */
  limitText: string | undefined;
  /** „Одобри“ е спряно: картите и листът отбелязват какво липсва. */
  showMissing: boolean;
  /** Промяна на една част, от сегашното ѝ състояние. */
  onChange: (id: string, change: (part: PartReview) => PartReview) => void;
  /** Предложен нов продукт е създаден или свързан в част. */
  onNewProductLinked: (name: string, ingredient: Ingredient) => void;
}

/**
 * Частите, отделени при внасянето (GLOSSARY: Внасяне на рецепта): сосът, маринатата или гарнитурата, всяка с избора какво
 * става с нея при „Одобри“. „Редактирай“ отваря формата на рецептата в лист. Без части не показва нищо.
 */
export function ImportParts({
  parts,
  limitText,
  showMissing,
  onChange,
  onNewProductLinked,
}: ImportPartsProps) {
  const headingId = useId();
  const [editingId, setEditingId] = useState<string>();
  const editing = parts.find(({ id }) => id === editingId);
  if (parts.length === 0) {
    return null;
  }
  return (
    <section className="import-parts" aria-labelledby={headingId}>
      <h2 id={headingId} className="suggestions__subtitle">
        Отделени рецепти
      </h2>
      {limitText && (
        <p className="suggestion-note suggestion-note--warning">{limitText}</p>
      )}
      {parts.map((part) => (
        <PartCard
          key={part.id}
          part={part}
          showMissing={showMissing}
          onChange={(change) => onChange(part.id, change)}
          onEdit={() => setEditingId(part.id)}
        />
      ))}
      {editing && (
        <Sheet title="Отделена рецепта" onClose={() => setEditingId(undefined)}>
          <RecipeForm
            controlled={{
              values: editing.values,
              onChange: (next) =>
                onChange(editing.id, (part) => ({
                  ...part,
                  values: typeof next === 'function' ? next(part.values) : next,
                })),
            }}
            requireResolvedIngredients
            onNewProductLinked={onNewProductLinked}
            withoutSource
            showErrors={showMissing}
          />
        </Sheet>
      )}
    </section>
  );
}

function editButtonId(partId: string): string {
  return `edit-part-${partId}`;
}

/** Показва частта, която спря „Одобри“: „Редактирай“ ѝ идва в средата на екрана, над лентата, и получава фокуса. */
export function showPart(partId: string): void {
  const button = document.getElementById(editButtonId(partId));
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: 'center' });
}

const NONE: ReadonlySet<string> = new Set();

function PartCard({
  part,
  showMissing,
  onChange,
  onEdit,
}: {
  part: CheckedPart;
  showMissing: boolean;
  onChange: (change: (part: PartReview) => PartReview) => void;
  onEdit: () => void;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const title = partTitle(part);
  const { duplicate, existing, missing } = part;
  return (
    <article className="import-part" aria-labelledby={id}>
      <h3 id={id} className="import-part__title">
        {title}
      </h3>
      <fieldset className="chips" aria-label={`Какво става с „${title}“`}>
        <label className="chip chip--radio">
          <input
            type="radio"
            name={`${id}-choice`}
            className="visually-hidden"
            checked={part.choice === 'new'}
            onChange={() =>
              onChange((current) => ({ ...current, choice: 'new' }))
            }
          />
          Нова рецепта
        </label>
        <label className="chip chip--radio">
          <input
            type="radio"
            name={`${id}-choice`}
            className="visually-hidden"
            checked={part.choice === 'existing'}
            // Без избрана рецепта първо я търси: изборът се сменя чак с нея.
            onChange={() =>
              existing
                ? onChange((current) => ({ ...current, choice: 'existing' }))
                : setPicking(true)
            }
          />
          Ползвай моята…
        </label>
      </fieldset>
      {part.choice === 'new' && (
        <>
          <NewPart values={part.values} />
          {duplicate && (
            <DuplicateWarning duplicate={duplicate}>
              <button
                type="button"
                className="button"
                onClick={() =>
                  onChange((current) => ({
                    ...current,
                    choice: 'existing',
                    existing: duplicate,
                  }))
                }
              >
                Ползвай нея
              </button>
              <button
                type="button"
                className="button button--quiet"
                onClick={() =>
                  onChange((current) => ({
                    ...current,
                    acceptedDuplicate: duplicate.id,
                  }))
                }
              >
                Създай въпреки това
              </button>
            </DuplicateWarning>
          )}
          {missing.length > 0 && (
            <p
              className={showMissing ? 'field__error' : 'import-part__missing'}
            >
              {missing.join(' · ')}
            </p>
          )}
          <div className="recipes__actions">
            <button
              id={editButtonId(part.id)}
              type="button"
              className="button button--quiet"
              aria-label={`Редактирай „${title}“`}
              onClick={onEdit}
            >
              Редактирай
            </button>
          </div>
        </>
      )}
      {part.choice === 'existing' && existing && (
        <>
          <p className="import-part__existing">Ползва се „{existing.title}“</p>
          <div className="recipes__actions">
            <button
              type="button"
              className="button button--quiet"
              onClick={() => setPicking(true)}
            >
              Смени
            </button>
          </div>
        </>
      )}
      {picking && (
        <LinkedRecipePicker
          title={`Вместо „${title}“`}
          excluded={NONE}
          onPick={({ id, title }) => {
            onChange((current) => ({
              ...current,
              choice: 'existing',
              existing: { id, title },
            }));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </article>
  );
}

/** Новата рецепта накратко, както е след редакцията; цялата е във формата ѝ. */
function NewPart({ values }: { values: RecipeFormValues }) {
  const servings = Number(values.servings);
  const minutes = Number(values.prepMinutes);
  return (
    <>
      <p className="recipe-view__meta">
        <KindBadge kind={values.kind} />
        {servings > 0 && <span>{formatServings(servings)}</span>}
        {values.yieldText.trim() !== '' && (
          <span className="recipe-view__yield">Добив: {values.yieldText}</span>
        )}
        {minutes > 0 && <span>{formatMinutes(minutes)}</span>}
        <span>
          {values.steps.length === 1
            ? '1 стъпка'
            : `${values.steps.length} стъпки`}
        </span>
      </p>
      <p className="import-part__products">
        {values.ingredients.map((row, index) => (
          <span key={row.key}>
            {index > 0 && ', '}
            {ingredientLineName(row)}
            {row.ingredient === null && (
              <>
                {' '}
                <span className="suggestion-card__new">нов</span>
              </>
            )}
          </span>
        ))}
      </p>
    </>
  );
}
