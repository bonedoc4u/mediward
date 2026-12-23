/**
 * The list plus whatever is still typed in its box. Used on save, so text that
 * was never confirmed with Enter or "Add" is not lost. A repeat (any letter
 * case) or an empty box returns the same list.
 */
export function withTyped(items: string[], typed: string): string[] {
  const value = typed.trim();
  if (!value || items.some(i => i.toLowerCase() === value.toLowerCase())) return items;
  return [...items, value];
}
