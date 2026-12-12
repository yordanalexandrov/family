import type { LinkedRecipe } from '@family/shared';
import { KindBadge } from './KindBadge';

/** Видът на свързаната рецепта (GLOSSARY: Свързана рецепта) и „Архивирана“, до заглавието ѝ. */
export function LinkedRecipeBadges({ recipe }: { recipe: LinkedRecipe }) {
  return (
    <>
      <KindBadge kind={recipe.kind} />
      {recipe.archivedAt !== null && <span className="badge">Архивирана</span>}
    </>
  );
}
