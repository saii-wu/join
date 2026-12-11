// Sends one application to the Apps Script web app and keeps trying through
// flaky networks. Safe to retry: the server dedupes on submissionId.
import type { FieldErrors, Payload } from './types';

export type FailReason = 'network' | 'timeout' | 'server' | 'busy' | 'bad_response' | 'rejected';

export type SubmitResult =
  | { ok: true; id: string }
  | { ok: false; kind: 'validation'; fields: FieldErrors }
  | { ok: false; kind: 'rate_limited' }
  | { ok: false; kind: 'failed'; reason: FailReason };

export type SubmitStatus = 'sending' | 'retrying' | 'offline';

export interface SubmitDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  isOnline: () => boolean;
  waitForOnline: () => Promise<void>;
  random: () => number;
}

export interface SubmitOptions {
  endpoint: string;
  /** Apps Script cold start plus a busy lock can take a while. */
  timeoutMs?: number;
  /** Pause before each retry; length = number of retries. */
  backoffMs?: readonly number[];
  onStatus?: (status: SubmitStatus, attempt: number) => void;
}

type AttemptResult = SubmitResult | { ok: false; kind: 'retry'; reason: FailReason };

export const browserDeps = (): SubmitDeps => ({
  fetch: (...args) => window.fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  isOnline: () => navigator.onLine !== false,
  waitForOnline: () =>
    new Promise((resolve) => {
      window.addEventListener('online', () => resolve(), { once: true });
    }),
  random: Math.random,
});

async function attemptOnce(body: string, endpoint: string, timeoutMs: number, deps: SubmitDeps): Promise<AttemptResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    // text/plain keeps this a "simple" CORS request: Apps Script cannot
    // answer a preflight, and it follows the 302 to googleusercontent.com.
    res = await deps.fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      redirect: 'follow',
      signal: ctrl.signal,
    });
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return { ok: false, kind: 'retry', reason: aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) return { ok: false, kind: 'retry', reason: 'server' };

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // Google answers with an HTML error page when the script crashes hard.
    return { ok: false, kind: 'retry', reason: 'bad_response' };
  }
  if (!data || typeof data !== 'object') return { ok: false, kind: 'retry', reason: 'bad_response' };
  const d = data as { ok?: unknown; id?: unknown; error?: unknown; fields?: unknown };

  if (d.ok === true) return { ok: true, id: typeof d.id === 'string' ? d.id : '' };
  switch (d.error) {
    case 'validation':
      return { ok: false, kind: 'validation', fields: (d.fields ?? {}) as FieldErrors };
    case 'rate_limited':
      return { ok: false, kind: 'rate_limited' };
    case 'bad_request':
      return { ok: false, kind: 'failed', reason: 'rejected' };
    case 'busy':
      return { ok: false, kind: 'retry', reason: 'busy' };
    default:
      return { ok: false, kind: 'retry', reason: 'server' };
  }
}

export async function submitApplication(
  payload: Payload,
  opts: SubmitOptions,
  deps: SubmitDeps,
): Promise<SubmitResult> {
  const timeoutMs = opts.timeoutMs ?? 25000;
  const backoff = opts.backoffMs ?? [1500, 4000, 9000];
  const body = JSON.stringify(payload);
  let last: FailReason = 'network';

  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    if (!deps.isOnline()) {
      opts.onStatus?.('offline', attempt);
      await deps.waitForOnline();
    }
    opts.onStatus?.(attempt === 0 ? 'sending' : 'retrying', attempt);

    const r = await attemptOnce(body, opts.endpoint, timeoutMs, deps);
    if (r.ok || r.kind !== 'retry') return r;
    last = r.reason;

    const pause = backoff[attempt];
    if (pause !== undefined) await deps.sleep(Math.round(pause * (0.75 + deps.random() * 0.5)));
  }
  return { ok: false, kind: 'failed', reason: last };
}
