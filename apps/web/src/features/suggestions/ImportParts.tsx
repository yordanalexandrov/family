import type { ImportPart, Ingredient } from '@family/shared';
import { useId } from 'react';
import { formatQuantity, formatServings } from '../../lib/format';
import { PreparationList } from '../preparation/PreparationList';
import { formatMinutes } from '../recipes/format';
import { KindBadge } from '../recipes/KindBadge';
import { StepPhotoThumbnail } from '../step-photos/StepPhotoThumbnail';

interface ImportPartsProps {
  parts: readonly ImportPart[];
  /** Продуктите от регистъра, с които са свързани редовете на частите. */
  linked: readonly Ingredient[];
}

/**
 * Частите, отделени при внасянето (GLOSSARY: Внасяне на рецепта): сосът, маринатата или гарнитурата, всяка със своите
 * продукти и стъпки, само за четене. Без части не показва нищо.
 */
export function ImportParts({ parts, linked }: ImportPartsProps) {
  const headingId = useId();
  if (parts.length === 0) {
    return null;
  }
  return (
    <section className="import-parts" aria-labelledby={headingId}>
      <h2 id={headingId} className="suggestions__subtitle">
        Отделени рецепти
      </h2>
      {parts.map((part) => (
        <ImportPartView key={part.id} part={part} linked={linked} />
      ))}
    </section>
  );
}

function ImportPartView({
  part,
  linked,
}: {
  part: ImportPart;
  linked: readonly Ingredient[];
}) {
  const id = useId();
  // Списъците на всяка част носят името ѝ: „Продукти“ и „Стъпки“ са и в основната.
  const of = `на „${part.title}“`;
  return (
    <article className="import-part" aria-labelledby={id}>
      <h3 id={id} className="import-part__title">
        {part.title}
      </h3>
      <p className="recipe-view__meta">
        <KindBadge kind={part.kind} />
        <span>{formatServings(part.servings)}</span>
        {part.yieldText !== null && (
          <span className="recipe-view__yield">Добив: {part.yieldText}</span>
        )}
        {part.prepMinutes !== null && (
          <span>{formatMinutes(part.prepMinutes)}</span>
        )}
      </p>
      {part.preparation.length > 0 && (
        <>
          <h4 className="import-part__subtitle">Подготовка</h4>
          <PreparationList
            preparation={part.preparation}
            label={`Подготовка ${of}`}
          />
        </>
      )}
      <h4 className="import-part__subtitle">Продукти</h4>
      <ul className="recipe-view__lines" aria-label={`Продукти ${of}`}>
        {part.ingredients.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: редовете нямат id, а само се четат.
          <li key={index} className="recipe-view__line">
            <span>
              {productName(line, linked)}
              {line.note !== null && ` (${line.note})`}
              {line.newProduct && (
                <>
                  {' '}
                  <span className="suggestion-card__new">нов</span>
                </>
              )}
            </span>
            <span className="import-part__quantity">
              {formatQuantity(line)}
            </span>
          </li>
        ))}
      </ul>
      <h4 className="import-part__subtitle">Стъпки</h4>
      <ol className="recipe-view__steps" aria-label={`Стъпки ${of}`}>
        {part.steps.map((step, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: стъпките нямат id, а редът им е смисълът.
          <li key={index}>
            <div className="recipe-view__step">
              <span className="recipe-view__step-text">{step.text}</span>
              {step.photoId && (
                <StepPhotoThumbnail
                  photoId={step.photoId}
                  label={`Снимката на стъпка ${index + 1} ${of}`}
                />
              )}
            </div>
          </li>
        ))}
      </ol>
      {part.tips !== null && (
        <>
          <h4 className="import-part__subtitle">Съвети</h4>
          <p className="recipe-view__tips">{part.tips}</p>
        </>
      )}
    </article>
  );
}

/** Името на свързания или на предложения нов продукт; продукт, изтрит след внасянето, вече няма име. */
function productName(
  line: ImportPart['ingredients'][number],
  linked: readonly Ingredient[],
): string {
  return (
    line.newProduct?.name ??
    linked.find((ingredient) => ingredient.id === line.ingredientId)?.name ??
    'Продукт извън регистъра'
  );
}
