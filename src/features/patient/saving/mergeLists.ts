/**
 * mergeLists.ts — combine two people's changes to the same list (audit F3).
 *
 * `from` is the list this phone started with, `mine` what it became here, and
 * `theirs` what the server holds now. Neither side's work may be dropped: when
 * in doubt an item stays, because an order or allergy too many is seen and
 * corrected, while a missing one is not.
 */
import { same } from './same';

interface Item { id?: string; task?: string; addedDate?: string; [key: string]: unknown }

/** Orders saved by very old versions have no id. */
const keyOf = (item: Item): string => item.id || `text:${item.addedDate ?? ''}:${item.task ?? ''}`;

const byKey = (items: readonly Item[]) => new Map(items.map(item => [keyOf(item), item]));

/** Orders and other lists whose items have an id. */
export function mergeById(from: readonly Item[], mine: readonly Item[], theirs: readonly Item[]): Item[] {
  const before = byKey(from), ours = byKey(mine), stored = byKey(theirs);
  const out: Item[] = [];
  for (const item of theirs) {
    const was = before.get(keyOf(item)), my = ours.get(keyOf(item));
    if (my) {
      // Field by field: what was changed here wins, the rest is theirs.
      const changed = Object.entries(my).filter(([k, v]) => !was || !same(v, was[k]));
      out.push({ ...item, ...Object.fromEntries(changed) });
    } else if (!was || !same(was, item)) {
      out.push(item); // new, or deleted here while a colleague changed it
    }
  }
  for (const item of mine) {
    if (stored.has(keyOf(item))) continue;
    const was = before.get(keyOf(item));
    // Not on the server: added here, or deleted there. Deleted there counts
    // only if it was not changed here.
    if (!was || !same(was, item)) out.push(item);
  }
  return out;
}

const norm = (name: string) => name.trim().toLowerCase();

/** Lists of names (allergies, comorbidities). Letter case is ignored. */
export function mergeNames(from: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] {
  const has = (list: readonly string[], name: string) => list.some(n => norm(n) === norm(name));
  const kept = theirs.filter(name => has(mine, name) || !has(from, name));
  return [...kept, ...mine.filter(name => !has(from, name) && !has(kept, name))];
}

/** The items that are not in `known`. */
export function missingFrom<T>(items: readonly T[], known: readonly T[]): T[] {
  const key = (item: T) => (typeof item === 'string' ? norm(item) : keyOf(item as Item));
  const have = new Set(known.map(key));
  return items.filter(item => !have.has(key(item)));
}
