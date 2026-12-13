import type { CookingExtra } from '@family/shared';
import { RecipeLink, type RecipeTarget } from './RecipeLink';
import './DinnerExtras.css';

interface DinnerExtrasProps {
  /** Допълненията към днешната вечеря (GLOSSARY: Допълнение към ястие), в реда им. */
  extras: readonly CookingExtra[];
  /** Къде води докосването; `null` (TV) — само показва. */
  target: RecipeTarget | null;
}

/**
 * „Към вечерята“ под ядрото: допълненията към днешната вечеря, готовите с отметка „готово“. Извън кръга, защото до 10
 * реда за докосване биха смалили всичко в него. Без допълнения го няма.
 */
export function DinnerExtras({ extras, target }: DinnerExtrasProps) {
  if (extras.length === 0) {
    return null;
  }
  return (
    <section className="extras" aria-label="Към вечерята">
      <h2 className="extras__title">Към вечерята</h2>
      <ul className="extras__list">
        {extras.map((extra) => (
          <li key={extra.recipeId} className="extras__item">
            {target ? (
              <RecipeLink
                recipeId={extra.recipeId}
                target={target}
                servings={extra.servings}
                className="extras__extra extras__extra--link"
              >
                <ExtraText extra={extra} />
              </RecipeLink>
            ) : (
              <div className="extras__extra">
                <ExtraText extra={extra} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExtraText({ extra }: { extra: CookingExtra }) {
  return (
    <>
      <span className="extras__name">{extra.title}</span>
      {extra.ready && (
        <>
          {' '}
          <span className="extras__ready">
            <span aria-hidden="true">✓ </span>готово
          </span>
        </>
      )}
    </>
  );
}
