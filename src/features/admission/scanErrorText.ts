/**
 * The reason the slip reader gave. For any refusal the Supabase client says only
 * "non-2xx status code"; the words are in the answer it carries.
 */
export async function scanErrorText(error: unknown): Promise<string> {
  const answer = (error as { context?: unknown } | null)?.context;
  if (answer instanceof Response) {
    try {
      const { error: reason } = await answer.json() as { error?: unknown };
      if (typeof reason === 'string' && reason) return reason;
    } catch { /* not from our function */ }
    return 'The slip could not be read. Try again, or type the details by hand.';
  }
  return 'The slip could not be sent. Check your connection and try again, or type the details by hand.';
}
