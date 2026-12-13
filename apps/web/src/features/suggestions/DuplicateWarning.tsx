import type { DuplicateOf } from '@family/shared';
import { type ReactNode, useId } from 'react';

/** Рецепта със същото заглавие вече е в регистъра: коя е и какво може да се направи (`children` са бутоните). */
export function DuplicateWarning({
  duplicate,
  children,
}: {
  duplicate: DuplicateOf;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    <section
      className="suggestion-note suggestion-note--warning suggestion-duplicate"
      aria-labelledby={labelId}
    >
      <p id={labelId} className="suggestion-note__label">
        Има рецепта със същото заглавие
      </p>
      <p className="suggestion-duplicate__title">{duplicate.title}</p>
      <div className="recipes__actions">{children}</div>
    </section>
  );
}
