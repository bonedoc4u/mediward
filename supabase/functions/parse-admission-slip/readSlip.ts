/**
 * readSlip.ts — sends one slip photo to Anthropic and returns the fields.
 * What was read is patient data: only status numbers may be logged here.
 */
import { buildOcrPrompt, type ComorbidityEntry } from './prompt.ts';
import { SlipError } from './slipError.ts';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

export interface SlipPhoto { base64: string; mimeType: string }

const TEXT_FIELDS = [
  'patient_name', 'age', 'gender', 'ip_number', 'date_of_admission',
  'mobile_number', 'mobile_conflict', 'diagnosis', 'mode_of_injury',
] as const;
export type SlipReading = Record<typeof TEXT_FIELDS[number], string> & { comorbidities: string[] };

const messageFor = (status: number) => {
  if (status === 401) return 'Slip scanning is not set up correctly. Tell your admin, and type the details by hand.';
  if (status === 429) return 'Too many slips are being read right now. Wait a moment and try again.';
  if (status === 400) return 'This photo could not be read. Take it again, or type the details by hand.';
  return 'The slip reader is not answering. Try again, or type the details by hand.';
};

/** The model may wrap its answer in prose; take the JSON out of it. */
function parseReading(text: string): SlipReading | null {
  try {
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '') as Record<string, unknown>;
    const reading = Object.fromEntries(TEXT_FIELDS.map(f => [f, String(parsed[f] ?? '')]));
    const list = Array.isArray(parsed.comorbidities) ? parsed.comorbidities.map(String).filter(Boolean) : [];
    return { ...reading, comorbidities: list } as SlipReading;
  } catch {
    return null;
  }
}

export async function readSlip(
  photo: SlipPhoto, comorbidityMap: ComorbidityEntry[], apiKey: string | undefined, send: typeof fetch,
): Promise<SlipReading> {
  if (!apiKey) throw new SlipError(503, 'Slip scanning is not set up. Type the details by hand.');

  const res = await send(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: photo.mimeType, data: photo.base64 } },
          { type: 'text', text: buildOcrPrompt(comorbidityMap) },
        ],
      }],
    }),
  });
  if (!res.ok) {
    console.error('Anthropic API error:', res.status);
    throw new SlipError(502, messageFor(res.status));
  }

  const answer = await res.json();
  const reading = parseReading(answer?.content?.[0]?.text ?? '');
  if (!reading) {
    console.error('Slip reading was not valid JSON');
    throw new SlipError(502, 'This slip could not be read. Take the photo again, or type the details by hand.');
  }
  return reading;
}
