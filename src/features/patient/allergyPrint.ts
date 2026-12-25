/**
 * allergyPrint — the allergy answer for PDFs. One the PDF cannot print
 * ("β-lactam", Malayalam) would come out as wrong letters. That is worse than
 * none, so the printout then says that there is one and where to read it.
 */
import { allergyText, type AllergyRecord } from './allergyAnswer';
import { isPrintable } from './printText';

export const ALLERGY_NOT_PRINTABLE = 'Allergy: YES - read it in the patient record';

export function allergyPrintText(p: AllergyRecord): string {
  const text = allergyText(p).replace(/\s+/g, ' ');
  return isPrintable(text) ? text : ALLERGY_NOT_PRINTABLE;
}
