/**
 * handle.ts — who may send a slip photo to be read, and when (audit SEC-108).
 * No Deno or URL imports, so the app's vitest suite runs this same file
 * (__tests__/parseAdmissionSlip.test.ts).
 *
 * Never log or return an error's own text here: it can hold patient details.
 */
import type { ComorbidityEntry } from './prompt.ts';
import type { SlipPhoto, SlipReading } from './readSlip.ts';
import { SlipError } from './slipError.ts';

/** A compressed photo is about 250 KB. */
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_PHOTO_CHARS = Math.ceil(MAX_PHOTO_BYTES / 3) * 4;
/** The photo plus the ward's comorbidity list. */
const MAX_BODY_CHARS = MAX_PHOTO_CHARS + 64 * 1024;
export const SCANS_PER_HOUR = 60;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export interface Deps {
  /** The signed-in user, or null when the login is not valid. */
  callerId: () => Promise<string | null>;
  /** False for anyone who is no longer staff, and for roles that cannot admit. */
  mayAdmit: () => Promise<boolean>;
  scansSince: (userId: string, since: Date) => Promise<number>;
  logScan: (details: string) => Promise<void>;
  read: (photo: SlipPhoto, comorbidityMap: ComorbidityEntry[]) => Promise<SlipReading>;
}

export interface Answer { status: number; body: SlipReading | { error: string } }

const TOO_LARGE = 'This photo is too large. Take it again, or type the details by hand.';

/** The photo and the comorbidity list, once the request is allowed to send them. */
async function photoFrom(req: Request): Promise<{ photo: SlipPhoto; comorbidityMap: ComorbidityEntry[] }> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_CHARS) throw new SlipError(413, TOO_LARGE);
  const text = await req.text();
  if (text.length > MAX_BODY_CHARS) throw new SlipError(413, TOO_LARGE);

  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(text); } catch { /* answered below */ }
  if (!body || typeof body !== 'object') throw new SlipError(400, 'The photo did not arrive. Please try again.');

  // Exactly true: an app that does not ask the question does not send this.
  if (body.photoConsent !== true) {
    throw new SlipError(403, 'Ask the patient or guardian before scanning. If you were not asked this, update the app or type the details by hand.');
  }
  const { image, mimeType = 'image/jpeg', comorbidityMap } = body;
  if (typeof image !== 'string' || !image) throw new SlipError(400, 'The photo did not arrive. Please try again.');
  if (image.length > MAX_PHOTO_CHARS) throw new SlipError(413, TOO_LARGE);
  if (typeof mimeType !== 'string' || !PHOTO_TYPES.includes(mimeType)) {
    throw new SlipError(415, 'This kind of picture cannot be read. Use a JPEG or PNG photo.');
  }
  return {
    photo: { base64: image, mimeType },
    comorbidityMap: Array.isArray(comorbidityMap) ? comorbidityMap as ComorbidityEntry[] : [],
  };
}

export async function handleSlip(req: Request, deps: Deps): Promise<Answer> {
  try {
    if (req.method !== 'POST') throw new SlipError(405, 'Method not allowed');
    const hasLogin = (req.headers.get('authorization') ?? '').startsWith('Bearer ');
    const userId = hasLogin ? await deps.callerId() : null;
    if (!userId) throw new SlipError(401, 'Please sign in again to scan.');
    if (!await deps.mayAdmit()) throw new SlipError(403, 'Your account cannot admit patients, so it cannot scan slips.');

    const { photo, comorbidityMap } = await photoFrom(req);

    if (await deps.scansSince(userId, new Date(Date.now() - 3_600_000)) >= SCANS_PER_HOUR) {
      throw new SlipError(429, `${SCANS_PER_HOUR} slips were scanned in the last hour, which is the limit. Type the details by hand for now.`);
    }
    // Before sending: a photo that cannot be recorded does not leave.
    await deps.logScan('Slip photo sent to Anthropic to be read. Patient or guardian agreed.');
    return { status: 200, body: await deps.read(photo, comorbidityMap) };
  } catch (err) {
    if (err instanceof SlipError) return { status: err.status, body: { error: err.message } };
    console.error('parse-admission-slip: a check or the reader failed');
    return { status: 500, body: { error: 'Scanning is not working right now. Type the details by hand.' } };
  }
}
