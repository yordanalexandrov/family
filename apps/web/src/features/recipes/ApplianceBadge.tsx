/** Значка „🔌 air fryer“: рецептата (или предложението) е за наш уред (GLOSSARY: Уред). */
export function ApplianceBadge({ name }: { name: string }) {
  return <span className="badge">🔌 {name}</span>;
}
