import type { LinkedRecipe } from '@family/shared';
import { Link } from '@tanstack/react-router';
import type { MouseEvent } from 'react';

interface CookingLinkedRecipesProps {
  recipes: readonly LinkedRecipe[];
  /** Обикновено докосване на линк; в нов раздел го отваря самият браузър. */
  onOpen: (id: string) => void;
}

function isPlainClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  );
}

/**
 * „Върви с“ в Готвене (GLOSSARY: Свързана рецепта): линкове към Готвене на свързаните рецепти, на един ред, който се
 * превърта настрани, за да остане височината за стъпката. Рецепта без свързани няма ред.
 */
export function CookingLinkedRecipes({
  recipes,
  onOpen,
}: CookingLinkedRecipesProps) {
  if (recipes.length === 0) {
    return null;
  }
  return (
    <div
      className="cooking-linked"
      // Плъзгането по реда го превърта, а не сменя стъпката (`CookingSteps`).
      onTouchStart={(event) => event.stopPropagation()}
    >
      <span id="cooking-linked" className="cooking-linked__label">
        Върви с
      </span>
      <ul className="cooking-linked__list" aria-labelledby="cooking-linked">
        {recipes.map((recipe) => (
          <li key={recipe.id}>
            <Link
              to="/recipes/$id/cook"
              params={{ id: recipe.id }}
              className="cooking-linked__link"
              onClick={(event) => {
                if (isPlainClick(event)) {
                  event.preventDefault();
                  onOpen(recipe.id);
                }
              }}
            >
              <span className="cooking-linked__title">{recipe.title}</span>
              {recipe.archivedAt !== null && (
                <>
                  {' '}
                  <span className="badge">Архивирана</span>
                </>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
