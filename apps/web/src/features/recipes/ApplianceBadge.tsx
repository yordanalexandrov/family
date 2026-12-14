interface ApplianceBadgeProps {
  name: string;
  /** Докосване на значката; без него тя е само текст. */
  onOpen?: (() => void) | undefined;
}

/** Над толкова знака името не се събира на два реда до „Продукти (N)“ в Готвене: там значката е на свой ред. */
const LONG_NAME = 22;

/** Значка „🔌 air fryer“: рецептата (или предложението) е за наш уред (GLOSSARY: Уред). */
export function ApplianceBadge({ name, onOpen }: ApplianceBadgeProps) {
  const long = name.length > LONG_NAME ? ' appliance-long' : '';
  if (!onOpen) {
    return <span className={`badge${long}`}>🔌 {name}</span>;
  }
  return (
    <button
      type="button"
      className={`appliance-badge${long}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span aria-hidden="true">🔌 </span>
      <span className="appliance-badge__name">{name}</span>
    </button>
  );
}
