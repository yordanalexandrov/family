import { RECIPE_KIND_LABELS_BG, type RecipeKind } from '@family/shared';

/** Значка с вида на рецептата (GLOSSARY: Вид на рецептата) при всичко без „Ястие“; ястието е без значка. */
export function KindBadge({ kind }: { kind: RecipeKind }) {
  return kind === 'dish' ? null : (
    <span className="badge">{RECIPE_KIND_LABELS_BG[kind]}</span>
  );
}
