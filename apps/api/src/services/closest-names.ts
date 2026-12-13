/** How alike two names must be to be offered, from 0 to 1; below it the names only share a few letters. */
const MIN_LIKENESS = 0.6;

/** Enough to choose from; the right one is nearly always among the first. */
const MAX_OFFERED = 5;

/** Shorter words („с“, „на“) say nothing about what the name is of. */
const MIN_WORD = 3;

/**
 * The names closest to `name`, the closest first, at most {@link MAX_OFFERED}: another form of the word („домати“ →
 * „домат“), a typo, a more general or a more exact name („кромид лук“ → „лук“). All are in their canonical form. Not
 * for an autocomplete: there the beginning of a word must match, here the name is whole but not ours.
 */
export function closestNames(
  name: string,
  candidates: readonly string[],
): string[] {
  const words = wordsOf(name);
  return candidates
    .map((candidate) => ({
      candidate,
      likeness: likeness(words, wordsOf(candidate)),
    }))
    .filter(({ likeness }) => likeness >= MIN_LIKENESS)
    .sort((a, b) => b.likeness - a.likeness)
    .slice(0, MAX_OFFERED)
    .map(({ candidate }) => candidate);
}

function wordsOf(name: string): string[] {
  return name.split(' ').filter((word) => word.length >= MIN_WORD);
}

/** The mean of how well the words of each name are found in the other, so extra words in either one count against it. */
function likeness(a: readonly string[], b: readonly string[]): number {
  return a.length === 0 || b.length === 0
    ? 0
    : (coverage(a, b) + coverage(b, a)) / 2;
}

function coverage(words: readonly string[], by: readonly string[]): number {
  const best = words.map((word) =>
    Math.max(...by.map((other) => wordLikeness(word, other))),
  );
  return best.reduce((sum, value) => sum + value, 0) / words.length;
}

function wordLikeness(a: string, b: string): number {
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

/** Levenshtein distance: the fewest letters to add, drop or change to get from `a` to `b`. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(
        Math.min(
          (previous[j] as number) + 1,
          (row[j - 1] as number) + 1,
          (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    previous = row;
  }
  return previous[b.length] as number;
}
