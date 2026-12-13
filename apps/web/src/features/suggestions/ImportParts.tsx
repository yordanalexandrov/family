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
import {
  type CheckedPart,
  type PartChoice,
  type PartReview,
  partTitle,
} from './part-review';

interface ImportPartsProps {
  parts: readonly CheckedPart[];
  /** „Върви с“ и частите заедно са над лимита: какво да се направи. */
  limitText: string | undefined;
  /** „Одобри“ е спряно: картите и листът отбелязват какво липсва. */
  showMissing: boolean;
  /** Защо частта не може да остане в рецептата; `undefined`, ако може. */
  mergeProblem: (part: PartReview) => string | undefined;
  /** Нов избор за част; „Остави в рецептата“ идва само без `mergeProblem`. */
  onChoose: (id: string, next: PartChoice) => void;
  /** Промяна на полетата на една част, от сегашното ѝ състояние. */
  onChange: (id: string, change: (part: PartReview) => PartReview) => void;
  /** Предложен нов продукт е създаден или свързан в част. */
  onNewProductLinked: (name: string, ingredient: Ingredient) => void;
}

/**
 * Частите, отделени при внасянето (GLOSSARY: Внасяне на рецепта): сосът, маринатата или гарнитурата, всяка с избора какво
 * става с нея при „Одобри“: нова рецепта, моя от регистъра или в основната. „Редактирай“ отваря формата на рецептата в
 * лист. Без части не показва нищо.
 */
export function ImportParts({
  parts,
  limitText,
  showMissing,
  mergeProblem,
  onChoose,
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
          mergeProblem={mergeProblem}
          onChoose={(next) => onChoose(part.id, next)}
          onAcceptDuplicate={(acceptedDuplicate) =>
            onChange(part.id, (current) => ({ ...current, acceptedDuplicate }))
          }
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
  mergeProblem,
  onChoose,
  onAcceptDuplicate,
  onEdit,
}: {
  part: CheckedPart;
  showMissing: boolean;
  mergeProblem: (part: PartReview) => string | undefined;
  onChoose: (next: PartChoice) => void;
  /** „Създай въпреки това“ до рецептата с това id. */
  onAcceptDuplicate: (recipeId: string) => void;
  onEdit: () => void;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  /** „Остави в рецептата“ е отказано: картата казва защо, докато причината не се оправи. */
  const [refused, setRefused] = useState(false);
  const refusal =
    refused && part.choice !== 'merged' ? mergeProblem(part) : undefined;
  const title = partTitle(part);
  const { duplicate, existing, missing } = part;
  return (
    <article className="import-part" aria-labelledby={id}>
      <h3 id={id} className="import-part__title">
        {title}
      </h3>
      {!part.revised && (
        <fieldset className="chips" aria-label={`Какво става с „${title}“`}>
          <label className="chip chip--radio">
            <input
              type="radio"
              name={`${id}-choice`}
              className="visually-hidden"
              checked={part.choice === 'new'}
              onChange={() => {
                setRefused(false);
                onChoose({ choice: 'new' });
              }}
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
              onChange={() => {
                setRefused(false);
                if (existing) {
                  onChoose({ choice: 'existing' });
                } else {
                  setPicking(true);
                }
              }}
            />
            Ползвай моята…
          </label>
          <label className="chip chip--radio">
            <input
              type="radio"
              name={`${id}-choice`}
              className="visually-hidden"
              checked={part.choice === 'merged'}
              onChange={() => {
                const problem = mergeProblem(part) !== undefined;
                setRefused(problem);
                if (!problem) {
                  onChoose({ choice: 'merged' });
                }
              }}
            />
            Остави в рецептата
          </label>
        </fieldset>
      )}
      {refusal && (
        <p className="field__error" role="alert">
          {refusal}
        </p>
      )}
      {part.choice === 'new' && (
        <>
          <NewPart values={part.values} />
          {duplicate && (
            <DuplicateWarning duplicate={duplicate}>
              <button
                type="button"
                className="button"
                onClick={() =>
                  onChoose({ choice: 'existing', existing: duplicate })
                }
              >
                Ползвай нея
              </button>
              <button
                type="button"
                className="button button--quiet"
                onClick={() => onAcceptDuplicate(duplicate.id)}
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
        </>
      )}
      {(part.choice === 'new' || refusal) && (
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
      {part.choice === 'merged' && <MergedPart part={part} />}
      {picking && (
        <LinkedRecipePicker
          title={`Вместо „${title}“`}
          excluded={NONE}
          onPick={({ id, title }) => {
            onChoose({ choice: 'existing', existing: { id, title } });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </article>
  );
}

/** Частта е в основната: къде е и кои нейни полета не влизат там. */
function MergedPart({ part: { values, revised } }: { part: CheckedPart }) {
  const left = [
    ...(values.prepMinutes.trim() ? ['времето'] : []),
    ...(values.yieldText.trim() ? ['добивът'] : []),
    ...(values.tips.trim() ? ['съветите'] : []),
    ...(values.appliance ? ['уредът'] : []),
    ...(values.linkedRecipes.length > 0 ? ['„Върви с“'] : []),
  ];
  return (
    <>
      <p className="import-part__existing">
        {revised
          ? 'Остава в рецептата: след поправката с AI не може да се отдели.'
          : 'Продуктите и стъпките са в рецептата горе.'}
      </p>
      {left.length > 0 && !revised && (
        <p className="import-part__products">Не влизат: {left.join(', ')}.</p>
      )}
    </>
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
