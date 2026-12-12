import { LINKED_RECIPES_MAX, type LinkedRecipe } from '@family/shared';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Sheet } from '../../components/Sheet';
import { move } from '../../lib/move';
import { LinkedRecipeBadges } from './LinkedRecipeBadges';
import { LinkedRecipePicker } from './LinkedRecipePicker';

interface LinkedRecipesFieldProps {
  linkedRecipes: readonly LinkedRecipe[];
  /** Самата рецепта, която не върви със себе си; нова рецепта и предложение нямат id. */
  recipeId: string | undefined;
  onChange: (linkedRecipes: LinkedRecipe[]) => void;
}

/**
 * Разделът „Върви с“ на формата за рецепта (GLOSSARY: Свързана рецепта): редове в реда им, „Добави рецепта“ с търсене в
 * регистъра и лист за един ред — местене и махане, както стъпките. Контролиран: стойностите са у родителя.
 */
export function LinkedRecipesField({
  linkedRecipes,
  recipeId,
  onChange,
}: LinkedRecipesFieldProps) {
  const [adding, setAdding] = useState(false);
  /** Рецептата в отворения лист, по id: местенето сменя индекса ѝ. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const index = linkedRecipes.findIndex((recipe) => recipe.id === editingId);
  const editing = linkedRecipes[index];

  return (
    <fieldset className="recipe-form__section recipe-form__wide">
      <legend>Върви с</legend>
      <p className="recipe-form__hint">
        Гарнитура, сос или друго със своя рецепта, до {LINKED_RECIPES_MAX}.
      </p>
      <ul className="linked-lines" aria-label="Върви с">
        {linkedRecipes.map((recipe) => (
          <li key={recipe.id}>
            <button
              type="button"
              className="linked-line"
              onClick={() => setEditingId(recipe.id)}
            >
              <span className="linked-line__title">{recipe.title}</span>
              <LinkedRecipeBadges recipe={recipe} />
            </button>
          </li>
        ))}
      </ul>
      {linkedRecipes.length < LINKED_RECIPES_MAX && (
        <button
          type="button"
          className="button button--quiet"
          onClick={() => setAdding(true)}
        >
          Добави рецепта
        </button>
      )}
      {/* Листовете са извън формата: Enter в търсенето не я праща. */}
      {adding &&
        createPortal(
          <LinkedRecipePicker
            excluded={
              new Set([
                ...(recipeId === undefined ? [] : [recipeId]),
                ...linkedRecipes.map((recipe) => recipe.id),
              ])
            }
            onPick={({ id, title, kind, archivedAt }) => {
              onChange([...linkedRecipes, { id, title, kind, archivedAt }]);
              setAdding(false);
            }}
            onClose={() => setAdding(false)}
          />,
          document.body,
        )}
      {editing &&
        createPortal(
          <Sheet title="Свързана рецепта" onClose={() => setEditingId(null)}>
            <p className="linked-line linked-line--static">
              <span className="linked-line__title">{editing.title}</span>
              <LinkedRecipeBadges recipe={editing} />
            </p>
            <div className="recipes__actions">
              <button
                type="button"
                className="button button--quiet"
                disabled={index === 0}
                onClick={() => onChange(move(linkedRecipes, index, index - 1))}
              >
                По-нагоре
              </button>
              <button
                type="button"
                className="button button--quiet"
                disabled={index === linkedRecipes.length - 1}
                onClick={() => onChange(move(linkedRecipes, index, index + 1))}
              >
                По-надолу
              </button>
              <button
                type="button"
                className="button button--quiet"
                onClick={() => {
                  onChange(
                    linkedRecipes.filter((recipe) => recipe.id !== editing.id),
                  );
                  setEditingId(null);
                }}
              >
                Премахни от „Върви с“
              </button>
            </div>
          </Sheet>,
          document.body,
        )}
    </fieldset>
  );
}
