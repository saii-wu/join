import { describe, expect, it, vi } from 'vitest';
import { submitApplication, type SubmitDeps, type SubmitStatus } from '../src/submit';
import type { Payload } from '../src/types';
import { validAnswers } from './fixtures';

const payload: Payload = {
  ...validAnswers(),
  submissionId: 'b6f1c2d4-0000-4000-8000-000000000001',
  source: 'kickoff',
  elapsedMs: 60000,
  website: '',
  privacyVersion: '2026-12-11',
};

type Step = { json: unknown; status?: number } | { throws: 'network' | 'abort' } | { text: string };

function deps(steps: Step[], online: boolean[] = []) {
  const calls: RequestInit[] = [];
  const sleeps: number[] = [];
  let i = 0;
  let o = 0;
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    calls.push(init ?? {});
    const s = steps[Math.min(i++, steps.length - 1)];
    if (!s) throw new Error('no step');
    if ('throws' in s) {
      if (s.throws === 'abort') throw new DOMException('aborted', 'AbortError');
      throw new TypeError('Failed to fetch');
    }
    if ('text' in s) return new Response(s.text, { status: 200, headers: { 'Content-Type': 'text/html' } });
    return new Response(JSON.stringify(s.json), { status: s.status ?? 200 });
  });
  const waitForOnline = vi.fn(async () => {});
  const d: SubmitDeps = {
    fetch: fetchImpl as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
    isOnline: () => online[o++] ?? true,
    waitForOnline,
    random: () => 0.5,
  };
  return { d, calls, sleeps, fetchImpl, waitForOnline };
}

const opts = { endpoint: 'https://script.google.com/macros/s/test/exec', backoffMs: [100, 200, 300] };

describe('submitApplication', () => {
  it('posts JSON as text/plain so the browser skips the CORS preflight', async () => {
    const t = deps([{ json: { ok: true, id: 'x' } }]);
    const res = await submitApplication(payload, opts, t.d);
    expect(res).toEqual({ ok: true, id: 'x' });
    const init = t.calls[0];
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('text/plain;charset=utf-8');
    expect(JSON.parse(String(init?.body))).toEqual(payload);
  });

  it('retries network errors and timeouts, then succeeds with the same body', async () => {
    const t = deps([{ throws: 'network' }, { throws: 'abort' }, { json: { ok: true, id: 'x' } }]);
    const statuses: SubmitStatus[] = [];
    const res = await submitApplication(payload, { ...opts, onStatus: (s) => statuses.push(s) }, t.d);
    expect(res.ok).toBe(true);
    expect(t.fetchImpl).toHaveBeenCalledTimes(3);
    expect(t.calls[0]?.body).toBe(t.calls[2]?.body);
    expect(t.sleeps).toEqual([100, 200]);
    expect(statuses).toEqual(['sending', 'retrying', 'retrying']);
  });

  it('retries when the server is busy or crashed', async () => {
    const t = deps([{ json: { ok: false, error: 'busy' } }, { text: '<html>Error</html>' }, { json: {}, status: 500 }, { json: { ok: true, id: 'x' } }]);
    const res = await submitApplication(payload, opts, t.d);
    expect(res.ok).toBe(true);
    expect(t.fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('gives up after the last retry and says why', async () => {
    const t = deps([{ throws: 'network' }]);
    const res = await submitApplication(payload, opts, t.d);
    expect(res).toEqual({ ok: false, kind: 'failed', reason: 'network' });
    expect(t.fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('does not retry validation errors', async () => {
    const t = deps([{ json: { ok: false, error: 'validation', fields: { email: 'invalid' } } }]);
    const res = await submitApplication(payload, opts, t.d);
    expect(res).toEqual({ ok: false, kind: 'validation', fields: { email: 'invalid' } });
    expect(t.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not retry rate limits or rejected requests', async () => {
    const a = deps([{ json: { ok: false, error: 'rate_limited' } }]);
    expect(await submitApplication(payload, opts, a.d)).toEqual({ ok: false, kind: 'rate_limited' });
    const b = deps([{ json: { ok: false, error: 'bad_request' } }]);
    expect(await submitApplication(payload, opts, b.d)).toEqual({ ok: false, kind: 'failed', reason: 'rejected' });
    expect(a.fetchImpl).toHaveBeenCalledTimes(1);
    expect(b.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('waits for the connection when offline before sending', async () => {
    const t = deps([{ json: { ok: true, id: 'x' } }], [false]);
    const statuses: SubmitStatus[] = [];
    const res = await submitApplication(payload, { ...opts, onStatus: (s) => statuses.push(s) }, t.d);
    expect(res.ok).toBe(true);
    expect(t.waitForOnline).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['offline', 'sending']);
  });

  it('aborts a hanging request after the timeout', async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      const d: SubmitDeps = {
        fetch: ((_u: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              aborted = true;
              reject(new DOMException('aborted', 'AbortError'));
            });
          })) as typeof fetch,
        sleep: async () => {},
        isOnline: () => true,
        waitForOnline: async () => {},
        random: () => 0.5,
      };
      const p = submitApplication(payload, { endpoint: 'x', timeoutMs: 1000, backoffMs: [] }, d);
      await vi.advanceTimersByTimeAsync(1001);
      expect(await p).toEqual({ ok: false, kind: 'failed', reason: 'timeout' });
      expect(aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
