const WORD = /\S+/gu;

export function countWords(text: string): number {
  return [...text.matchAll(WORD)].length;
}

export function limitWords(text: string, maxWords: number): string {
  if (maxWords <= 0) return "";
  const words = [...text.matchAll(WORD)];
  if (words.length <= maxWords) return text.trimEnd();

  const lastAllowed = words[maxWords - 1];
  const end = lastAllowed.index! + lastAllowed[0].length;
  return text.slice(0, end).trimEnd();
}
