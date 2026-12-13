/** The keys of a fixed list with what they mean, for a description: „dish = Ястие, …“. */
export function legend(labels: Record<string, string>): string {
  return Object.entries(labels)
    .map(([key, label]) => `${key} = ${label}`)
    .join(', ');
}
