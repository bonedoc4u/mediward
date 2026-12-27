/** Audit SEC-108: who may send a slip photo to the outside AI company, and what is logged. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleSlip, MAX_PHOTO_BYTES, SCANS_PER_HOUR, type Deps } from '../supabase/functions/parse-admission-slip/handle';
import { readSlip } from '../supabase/functions/parse-admission-slip/readSlip';

const SECRET = 'Fake Patient Name';
const good = { image: 'AAAA', mimeType: 'image/jpeg', comorbidityMap: [{ short: 'HTN', full: 'Hypertension' }], photoConsent: true };
const request = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer x' }) =>
  new Request('http://localhost/', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

/** Anthropic, faked. */
let send: ReturnType<typeof vi.fn>;
let deps: Deps;
const answers = (text: string, status = 200) =>
  send.mockResolvedValue(new Response(JSON.stringify({ content: [{ text }] }), { status }));
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  send = vi.fn();
  answers(`Here it is: {"patient_name":"${SECRET}","age":60,"comorbidities":["Hypertension",""]}`);
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  deps = {
    callerId: vi.fn().mockResolvedValue('u1'), mayAdmit: vi.fn().mockResolvedValue(true),
    scansSince: vi.fn().mockResolvedValue(0), logScan: vi.fn().mockResolvedValue(undefined),
    read: (photo, map) => readSlip(photo, map, 'fake-key', send as unknown as typeof fetch),
  };
});
afterEach(() => { logged.mockRestore(); });

const refusedWith = async (status: number, req: Request) => {
  const answer = await handleSlip(req, deps);
  expect(answer.status).toBe(status);
  expect(send).not.toHaveBeenCalled();
  expect((answer.body as { error: string }).error).toBeTruthy();
  return (answer.body as { error: string }).error;
};

describe('an allowed scan', () => {
  it('is recorded first, without patient details, and then read', async () => {
    deps.logScan = vi.fn().mockImplementation(async () => { expect(send).not.toHaveBeenCalled(); });
    const { status, body } = await handleSlip(request(good), deps);
    expect(status).toBe(200);
    expect(body).toMatchObject({ patient_name: SECRET, age: '60', mobile_number: '', comorbidities: ['Hypertension'] });
    expect(deps.logScan).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(send.mock.calls[0][1].body);
    expect(sent.messages[0].content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: 'AAAA' });
    expect(sent.messages[0].content[1].text).toContain('HTN=Hypertension');
  });
});

describe('no photo leaves', () => {
  it.each([undefined, false, 'true', 1])('without the agreement (%s)', async photoConsent => {
    expect(await refusedWith(403, request({ ...good, photoConsent }))).toMatch(/Ask the patient or guardian/);
  });

  it('without a login, or with one that is not valid', async () => {
    await refusedWith(401, request(good, {}));
    deps.callerId = vi.fn().mockResolvedValue(null);
    await refusedWith(401, request(good));
  });

  it('for removed staff and roles that cannot admit', async () => {
    deps.mayAdmit = vi.fn().mockResolvedValue(false);
    await refusedWith(403, request(good));
  });

  it('when it is too large, whether or not the size was declared', async () => {
    const image = 'A'.repeat(Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 4);
    await refusedWith(413, request({ ...good, image }));
    await refusedWith(413, request(good, { authorization: 'Bearer x', 'content-length': '99999999' }));
  });

  it('when it is not a photo', async () => {
    await refusedWith(415, request({ ...good, mimeType: 'application/pdf' }));
    await refusedWith(400, request({ ...good, image: '' }));
    await refusedWith(400, request('not json'));
    await refusedWith(400, request('null'));
  });

  it('after the hourly limit', async () => {
    deps.scansSince = vi.fn().mockResolvedValue(SCANS_PER_HOUR - 1);
    expect((await handleSlip(request(good), deps)).status).toBe(200);
    send.mockClear();
    deps.scansSince = vi.fn().mockResolvedValue(SCANS_PER_HOUR);
    await refusedWith(429, request(good));
  });

  it.each(['callerId', 'mayAdmit', 'scansSince', 'logScan'] as const)('when %s fails', async check => {
    deps[check] = vi.fn().mockRejectedValue(new Error('down'));
    await refusedWith(500, request(good));
  });
});

describe('patient details stay out of logs and error messages', () => {
  const expectQuiet = (body: unknown) => {
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(SECRET);
  };

  it('when the answer is not readable', async () => {
    answers(`{"patient_name": "${SECRET}`);
    const { status, body } = await handleSlip(request(good), deps);
    expect(status).toBe(502);
    expectQuiet(body);
  });

  it.each([400, 401, 429, 500])('when Anthropic refuses with %s', async refusal => {
    send.mockResolvedValue(new Response(`error about ${SECRET}`, { status: refusal }));
    const { status, body } = await handleSlip(request(good), deps);
    expect(status).toBe(502);
    expectQuiet(body);
  });

  it('when something throws', async () => {
    send.mockRejectedValue(new Error(SECRET));
    const { status, body } = await handleSlip(request(good), deps);
    expect(status).toBe(500);
    expectQuiet(body);
  });
});
