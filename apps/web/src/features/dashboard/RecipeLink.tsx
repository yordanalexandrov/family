import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

/** Къде води рецепта от дашборда: телефон — в изгледа ѝ (`view`), kiosk — в Готвене (`cooking`). */
export type RecipeTarget = 'view' | 'cooking';

interface RecipeLinkProps {
  recipeId: string;
  target: RecipeTarget;
  /** Порциите за Готвене; без тях (по-стар сървър) или при 0 Готвене е с порциите на рецептата. */
  servings: number | undefined;
  className: string;
  children: ReactNode;
}

/** Връзка към рецепта от дашборда: вечерята и допълненията към нея. */
export function RecipeLink({
  recipeId,
  target,
  servings,
  className,
  children,
}: RecipeLinkProps) {
  if (target === 'cooking') {
    return (
      <Link
        to="/recipes/$id/cook"
        params={{ id: recipeId }}
        search={servings ? { servings } : {}}
        className={className}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link to="/recipes/$id" params={{ id: recipeId }} className={className}>
      {children}
    </Link>
  );
}
