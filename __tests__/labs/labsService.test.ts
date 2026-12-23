/** The lab query: one hospital only, never a silently cut-off answer. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[], cap: 1000, count: undefined as number | undefined,
  filters: [] as [string, unknown][], error: null as { message: string } | null, upsert: vi.fn(),
}));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => {
      const q: Record<string, unknown> = { upsert: db.upsert };
      let hospital: unknown;
      q.select = () => q;
      q.in = (c: string, v: unknown) => { db.filters.push([c, v]); return q; };
      q.eq = (c: string, v: unknown) => { db.filters.push([c, v]); hospital = v; return q; };
      q.order = () => q;
      q.range = async (from: number, to: number) => {
        const mine = db.rows.filter(r => !hospital || r.hospital_id === hospital);
        return { data: mine.slice(from, Math.min(to + 1, from + db.cap)), count: db.count ?? mine.length, error: db.error };
      };
      return q;
    },
  },
}));
import { fetchLabsForPatients, insertLab } from '../../services/labsService';

const row = (i: number, ip = 'TEST-01', hospital = 'h-1') => ({
  id: `l${i}`, patient_ip_no: ip, hospital_id: hospital, date: '2026-12-23', type: 'Hb', value: '9.5',
  sample_time: '16:30:00', created_at: '2026-12-23T11:00:00Z',
});
beforeEach(() => { Object.assign(db, { rows: [], cap: 1000, count: undefined, filters: [], error: null }); db.upsert.mockReset().mockResolvedValue({ error: null }); });

describe('fetchLabsForPatients', () => {
  it('asks for the given hospital only and reads number, time and entry time', async () => {
    db.rows = [row(1), row(2, 'TEST-01', 'h-2')];
    const labs = await fetchLabsForPatients(['TEST-01'], 'h-1');
    expect(db.filters).toContainEqual(['hospital_id', 'h-1']);
    expect(labs).toEqual({ 'TEST-01': [{ id: 'l1', date: '2026-12-23', type: 'Hb', value: 9.5, sampleTime: '16:30', createdAt: '2026-12-23T11:00:00Z' }] });
  });
  it('gets every row when there are more than one answer can hold', async () => {
    db.rows = Array.from({ length: 2345 }, (_, i) => row(i));
    expect((await fetchLabsForPatients(['TEST-01'], 'h-1'))['TEST-01']).toHaveLength(2345);
    db.cap = 100; // a server set to a lower limit than we ask for
    expect((await fetchLabsForPatients(['TEST-01'], 'h-1'))['TEST-01']).toHaveLength(2345);
  });
  it('fails instead of returning part of the results', async () => {
    db.rows = [row(1)]; db.count = 5;
    await expect(fetchLabsForPatients(['TEST-01'], 'h-1')).rejects.toThrow(/only part/);
  });
  it('fails when the server refuses', async () => {
    db.error = { message: 'boom' };
    await expect(fetchLabsForPatients(['TEST-01'], 'h-1')).rejects.toThrow('boom');
  });
  it('asks nothing for an empty list', async () => {
    expect(await fetchLabsForPatients([], 'h-1')).toEqual({});
    expect(db.filters).toEqual([]);
  });
});

it('insertLab sends the sample time, or null when it is not known', async () => {
  await insertLab('TEST-01', { id: 'a', date: '2026-12-23', type: 'Hb', value: 4, sampleTime: '16:30' }, 'h-1');
  await insertLab('TEST-01', { id: 'b', date: '2026-12-23', type: 'Hb', value: 5 }, 'h-1');
  expect(db.upsert.mock.calls.map(c => c[0].sample_time)).toEqual(['16:30', null]);
});
