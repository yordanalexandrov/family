interface ApplianceBadgeProps {
  name: string;
  /** Докосване на значката; без него тя е само текст. */
  onOpen?: (() => void) | undefined;
}

/** Значка „🔌 air fryer“: рецептата (или предложението) е за наш уред (GLOSSARY: Уред). */
export function ApplianceBadge({ name, onOpen }: ApplianceBadgeProps) {
  if (!onOpen) {
    return <span className="badge">🔌 {name}</span>;
  }
  return (
    <button
      type="button"
      className="appliance-badge"
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span aria-hidden="true">🔌 </span>
      <span className="appliance-badge__name">{name}</span>
    </button>
  );
}
