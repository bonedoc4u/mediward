/**
 * Free text for PDFs. The built-in PDF letters cover English and Western
 * European text only; anything else (Malayalam, "↓") prints as wrong letters.
 */
const PRINTABLE = /^[\x20-\x7e\xa0-\xff–—‘’“”•…]*$/;
const SAME_MEANING: Record<string, string> = { '≥': '>=', '≤': '<=', '→': '->', '\u200b': '', '\u200d': '' };

export const isPrintable = (text: string): boolean => PRINTABLE.test(text);

/** The text on one line as a PDF can print it, or null when it cannot. */
export function printText(text: string): string | null {
  const line = text.replace(/[≥≤→\u200b\u200d]/g, c => SAME_MEANING[c]).replace(/\s+/g, ' ').trim();
  return isPrintable(line) ? line : null;
}
