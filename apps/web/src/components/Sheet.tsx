import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import './Sheet.css';
import { useSheetDrag } from './sheet-drag';
import { useSheetHistory } from './sheet-history';

/**
 * Заглавието за окото: непрекъсваем интервал преди „·“ („Пиле с ориз · Стъпка 2 · 15 мин“), за да не почва
 * пренесеният ред с точката. Името на листа за екранния четец остава както е.
 */
function noLeadingDot(title: string): string {
  return title.replaceAll(' · ', '\u00a0· ');
}

/** Най-горният от отворените листове и прозорци: последният в документа. */
function isTopDialog(panel: HTMLElement | null): boolean {
  const dialogs = document.querySelectorAll('[aria-modal="true"]');
  return dialogs[dialogs.length - 1] === panel;
}

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Без „Готово“ в заглавието: листът сам носи бутоните си (напр. потвърждение) и сам слага фокуса. */
  hideClose?: boolean;
  /** Надписът на бутона в заглавието, ако не е „Готово“ (напр. „Затвори“, когато записът е отделен бутон в листа). */
  closeLabel?: string;
  /** Получава фокуса при отваряне вместо „Готово“ (напр. полето на листа, в което се пише веднага). */
  focusRef?: RefObject<HTMLElement | null>;
}

/**
 * Лист отдолу на телефона, прозорец на таблета: „Готово“ в лепкавото заглавие, Escape и фонът го затварят, а на телефона
 * и плъзгане надолу за дръжката (или съдържанието, превъртяно до горе). Съдържанието е в `.sheet__section` (и
 * `.sheet__row` за ред от полета). Отвореният лист е запис в историята: „назад“ го затваря. От лист
 * над лист се затваря само горният.
 */
export function Sheet({
  title,
  onClose,
  children,
  hideClose,
  closeLabel = 'Готово',
  focusRef,
}: SheetProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  useSheetHistory(onClose);
  useSheetDrag(panelRef, onClose);
  // Само при отваряне: ново изобразяване на родителя (нов `onClose`) не мести фокуса.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `focusRef` е ref, чете се при отваряне
  useEffect(() => {
    (focusRef?.current ?? closeRef.current)?.focus();
  }, []);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && isTopDialog(panelRef.current)) {
        // Листът под този слуша същия клавиш, а след затварянето би бил най-горният.
        event.stopImmediatePropagation();
        onClose();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="sheet">
      <button
        type="button"
        className="sheet__backdrop"
        aria-label="Затвори"
        tabIndex={-1}
        onClick={onClose}
      />
      <section
        ref={panelRef}
        className="sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="sheet__header">
          <span className="sheet__handle" aria-hidden="true" />
          <h2 className="sheet__title">{noLeadingDot(title)}</h2>
          {!hideClose && (
            <button
              ref={closeRef}
              type="button"
              className="button button--quiet"
              onClick={onClose}
            >
              {closeLabel}
            </button>
          )}
        </header>
        {children}
      </section>
    </div>
  );
}
