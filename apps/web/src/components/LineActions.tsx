interface LineActionsProps {
  /** Номерът на реда, от 1. */
  number: number;
  count: number;
  /** Надписът на махането, напр. „Премахни стъпка“. */
  removeLabel: string;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

/** Действията в листа на един ред от подреден списък: „По-нагоре“, „По-надолу“ и махане. */
export function LineActions({
  number,
  count,
  removeLabel,
  onMoveUp,
  onMoveDown,
  onRemove,
}: LineActionsProps) {
  return (
    <div className="recipes__actions">
      <button
        type="button"
        className="button button--quiet"
        disabled={number === 1}
        onClick={onMoveUp}
      >
        По-нагоре
      </button>
      <button
        type="button"
        className="button button--quiet"
        disabled={number === count}
        onClick={onMoveDown}
      >
        По-надолу
      </button>
      <button type="button" className="button button--quiet" onClick={onRemove}>
        {removeLabel}
      </button>
    </div>
  );
}
