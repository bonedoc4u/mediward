/**
 * allergyPrint — the allergy answer for PDFs. The built-in PDF letters cover
 * English and Western European text only; anything else ("β-lactam", Malayalam)
 * prints as wrong characters. A garbled allergy is worse than none, so the
 * printout then says that there is one and where to read it.
 */
import { allergyText, type AllergyRecord } from './allergyAnswer';

const PRINTABLE = /^[\x20-\x7e\xa0-\xff–—‘’“”•…]*$/;

export const ALLERGY_NOT_PRINTABLE = 'Allergy: YES - read it in the patient record';

export function allergyPrintText(p: AllergyRecord): string {
  const text = allergyText(p).replace(/\s+/g, ' ');
  return PRINTABLE.test(text) ? text : ALLERGY_NOT_PRINTABLE;
}
