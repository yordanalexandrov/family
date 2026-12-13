import type { LinkedRecipe } from '@family/shared';
import { KindBadge } from './KindBadge';

/** Видът на свързаната рецепта (GLOSSARY: Свързана рецепта) или на допълнението към ястие и „Архивирана“, до заглавието ѝ. */
export function LinkedRecipeBadges({
  recipe,
}: {
  recipe: Pick<LinkedRecipe, 'kind' | 'archivedAt'>;
}) {
  return (
    <>
      <KindBadge kind={recipe.kind} />
      {recipe.archivedAt !== null && <span className="badge">Архивирана</span>}
    </>
  );
}
