import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';
import { VALIDATION_CASES, validAnswers } from './fixtures';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Code.js is plain Apps Script JS evaluated in a vm context, so it has no types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Server = Record<string, any>;

function loadServer(globals: Record<string, unknown> = {}): Server {
  const ctx = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    ...globals,
  });
  for (const f of ['apps-script/Options.js', 'apps-script/Code.js']) {
    vm.runInContext(readFileSync(ROOT + f, 'utf8'), ctx, { filename: f });
  }
  return ctx as Server;
}

const NOW = new Date('2026-12-12T10:00:00Z');

function payload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...validAnswers(),
    submissionId: 'b6f1c2d4-0000-4000-8000-000000000001',
    source: 'kickoff',
    elapsedMs: 60000,
    website: '',
    privacyVersion: '2026-12-11',
    ...over,
  };
}

function fakes(opts: { quota?: number; sendError?: string; lockOk?: boolean } = {}) {
  const cache = new Map<string, string>();
  const rows: unknown[][] = [];
  const raw: unknown[][] = [];
  const emailStatus = new Map<string, string>();
  const sent: Record<string, string>[] = [];
  const svc = {
    now: () => NOW,
    cache: {
      get: (k: string) => cache.get(k) ?? null,
      put: (k: string, v: string) => void cache.set(k, v),
    },
    lock: { tryLock: () => opts.lockOk ?? true, releaseLock() {} },
    store: {
      hasSubmission: (id: string) => rows.some((r) => r.includes(id)),
      append: (row: unknown[], rawRow: unknown[]) => {
        rows.push(row);
        raw.push(rawRow);
      },
      setEmailStatus: (id: string, s: string) => void emailStatus.set(id, s),
    },
    mail: {
      getRemainingDailyQuota: () => opts.quota ?? 100,
      sendEmail: (m: Record<string, string>) => {
        if (opts.sendError) throw new Error(opts.sendError);
        sent.push(m);
      },
    },
  };
  return { svc, cache, rows, raw, emailStatus, sent };
}

let server: Server;
beforeEach(() => {
  server = loadServer();
});

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no item at ${i}`);
  return v;
}

function col(key: string): number {
  return server.COLUMNS.findIndex((c: { key: string }) => c.key === key);
}

describe('Options.js', () => {
  it('is in sync with src/options.json (run npm run gas:gen)', () => {
    const json = JSON.parse(readFileSync(ROOT + 'src/options.json', 'utf8'));
    expect(JSON.parse(JSON.stringify(server.OPTIONS))).toEqual(json);
  });

  it('maps every interest except "Not sure yet" to a team', () => {
    for (const i of server.OPTIONS.interests) {
      if (i.id === server.OPTIONS.exclusiveInterest) expect(server.INTEREST_TEAMS[i.id]).toBe('');
      else expect(server.TEAMS).toContain(server.INTEREST_TEAMS[i.id]);
    }
  });
});

describe('validateApplication (shared cases)', () => {
  for (const c of VALIDATION_CASES) {
    it(c.name, () => {
      const r = server.validateApplication(payload(c.answers as unknown as Record<string, unknown>));
      const errors = r.ok ? {} : JSON.parse(JSON.stringify(r.errors));
      expect(errors).toEqual(c.errors);
    });
  }

  it('rejects consent sent as a string', () => {
    const r = server.validateApplication(payload({ consent: 'true' }));
    expect(r.ok).toBe(false);
    expect(r.errors.consent).toBe('required');
  });

  it('rejects interests that are not an array', () => {
    const r = server.validateApplication(payload({ interests: 'build' }));
    expect(r.errors.interests).toBe('required');
  });
});

describe('parseBody', () => {
  it('parses a JSON object', () => {
    expect(server.parseBody('{"a":1}').a).toBe(1);
  });
  it.each([null, '', 'not json', '[1,2]', '"str"', 'x'.repeat(20001)])('rejects %#', (body) => {
    expect(server.parseBody(body)).toBeNull();
  });
});

describe('handleSubmission', () => {
  it('stores the application, sends the email and returns ok', () => {
    const f = fakes();
    const res = server.handleSubmission(payload(), f.svc);

    expect(res).toEqual({ ok: true, id: 'b6f1c2d4-0000-4000-8000-000000000001' });
    expect(f.rows).toHaveLength(1);
    const row = at(f.rows, 0);
    expect(row).toHaveLength(server.COLUMNS.length);
    expect(row[col('submittedAt')]).toBe(NOW);
    expect(row[col('status')]).toBe('new');
    expect(row[col('email')]).toBe('anna.huber@s.wu.ac.at');
    expect(row[col('linkedin')]).toBe('https://linkedin.com/in/anna-huber');
    expect(row[col('interests')]).toBe('Build AI solutions for real companies');
    expect(row[col('suggestedTeams')]).toBe('Labs');
    expect(row[col('source')]).toBe('kickoff');
    expect(row[col('consent')]).toBe('yes (privacy note 2026-12-11)');

    expect(f.raw).toHaveLength(1);
    const rawPayload = JSON.parse(at(f.raw, 0)[2] as string);
    expect(rawPayload.email).toBe('Anna.Huber@s.wu.ac.at');
    expect(rawPayload).not.toHaveProperty('website');

    expect(f.sent).toHaveLength(1);
    expect(at(f.sent, 0).to).toBe('anna.huber@s.wu.ac.at');
    expect(at(f.sent, 0).subject).toContain('Anna');
    expect(at(f.sent, 0).replyTo).toBe('contactsolutionsaii@gmail.com');
    expect(f.emailStatus.get('b6f1c2d4-0000-4000-8000-000000000001')).toBe('sent');
  });

  it('writes two interests as labels and teams', () => {
    const f = fakes();
    server.handleSubmission(payload({ interests: ['partners', 'create'] }), f.svc);
    expect(at(f.rows, 0)[col('interests')]).toBe(
      'Work with partners and make big things happen; Create content, design, video',
    );
    expect(at(f.rows, 0)[col('suggestedTeams')]).toBe('Partners, Studio');
  });

  it('leaves suggested teams empty for "Not sure yet"', () => {
    const f = fakes();
    server.handleSubmission(payload({ interests: ['unsure'] }), f.svc);
    expect(at(f.rows, 0)[col('suggestedTeams')]).toBe('');
  });

  it('writes the typed name for Other universities', () => {
    const f = fakes();
    server.handleSubmission(payload({ university: 'Other', universityOther: 'JKU Linz' }), f.svc);
    expect(at(f.rows, 0)[col('university')]).toBe('JKU Linz (other)');
  });

  it('stores formula-like input as plain text', () => {
    const f = fakes();
    server.handleSubmission(
      payload({ firstName: '=HYPERLINK("http://x","y")', experience: '-1+2 is my favourite formula, honestly' }),
      f.svc,
    );
    expect(at(f.rows, 0)[col('firstName')]).toBe('\'=HYPERLINK("http://x","y")');
    expect(at(f.rows, 0)[col('experience')]).toBe("'-1+2 is my favourite formula, honestly");
  });

  it('defaults an unknown source to "direct"', () => {
    const f = fakes();
    server.handleSubmission(payload({ source: '<script>' }), f.svc);
    expect(at(f.rows, 0)[col('source')]).toBe('direct');
  });

  it('returns field errors without storing anything', () => {
    const f = fakes();
    const res = server.handleSubmission(payload({ email: 'nope' }), f.svc);
    expect(JSON.parse(JSON.stringify(res))).toEqual({ ok: false, error: 'validation', fields: { email: 'invalid' } });
    expect(f.rows).toHaveLength(0);
    expect(f.sent).toHaveLength(0);
  });

  it.each([null, {}, { ...payload(), submissionId: 'short' }, { ...payload(), submissionId: 'a b c d e f g h' }])(
    'rejects a malformed request %#',
    (data) => {
      const f = fakes();
      expect(server.handleSubmission(data, f.svc)).toEqual({ ok: false, error: 'bad_request' });
      expect(f.rows).toHaveLength(0);
    },
  );

  it('silently drops honeypot hits', () => {
    const f = fakes();
    const res = server.handleSubmission(payload({ website: 'http://spam.example' }), f.svc);
    expect(res.ok).toBe(true);
    expect(f.rows).toHaveLength(0);
    expect(f.sent).toHaveLength(0);
  });

  it.each([1000, undefined, 'fast'])('silently drops submissions filled in too fast (%s)', (elapsedMs) => {
    const f = fakes();
    const res = server.handleSubmission(payload({ elapsedMs }), f.svc);
    expect(res.ok).toBe(true);
    expect(f.rows).toHaveLength(0);
  });

  it('stores a retried submission only once', () => {
    const f = fakes();
    server.handleSubmission(payload(), f.svc);
    const again = server.handleSubmission(payload(), f.svc);
    expect(again.ok).toBe(true);
    expect(f.rows).toHaveLength(1);
    expect(f.sent).toHaveLength(1);
  });

  it('finds a retried submission in the sheet when the cache was lost', () => {
    const f = fakes();
    server.handleSubmission(payload(), f.svc);
    f.cache.clear();
    const again = server.handleSubmission(payload(), f.svc);
    expect(again.ok).toBe(true);
    expect(f.rows).toHaveLength(1);
    expect(f.sent).toHaveLength(1);
  });

  it('queues the email when the daily quota is used up', () => {
    const f = fakes({ quota: 0 });
    const res = server.handleSubmission(payload(), f.svc);
    expect(res.ok).toBe(true);
    expect(f.rows).toHaveLength(1);
    expect(f.sent).toHaveLength(0);
    expect(f.emailStatus.get(payload().submissionId as string)).toBe('queued');
  });

  it('queues the email when Gmail fails, keeping the application', () => {
    const f = fakes({ sendError: 'Service invoked too many times' });
    const res = server.handleSubmission(payload(), f.svc);
    expect(res.ok).toBe(true);
    expect(f.rows).toHaveLength(1);
    expect(f.emailStatus.get(payload().submissionId as string)).toBe('queued');
  });

  it('marks an address Gmail refuses as failed instead of retrying forever', () => {
    const f = fakes({ sendError: 'Invalid email: anna.huber@s.wu.ac.at' });
    server.handleSubmission(payload(), f.svc);
    expect(f.emailStatus.get(payload().submissionId as string)).toBe('failed: invalid address');
  });

  it('limits repeated submissions from one email', () => {
    const f = fakes();
    for (let i = 0; i < 3; i++) {
      const r = server.handleSubmission(payload({ submissionId: `aaaaaaaa-000${i}` }), f.svc);
      expect(r.ok).toBe(true);
    }
    const fourth = server.handleSubmission(payload({ submissionId: 'aaaaaaaa-0009' }), f.svc);
    expect(fourth).toEqual({ ok: false, error: 'rate_limited' });
    expect(f.rows).toHaveLength(3);
  });

  it('limits total submissions per minute', () => {
    const f = fakes();
    f.cache.set('g:' + Math.floor(NOW.getTime() / 60000), String(server.CONFIG.GLOBAL_LIMIT_PER_MIN));
    expect(server.handleSubmission(payload(), f.svc)).toEqual({ ok: false, error: 'rate_limited' });
  });

  it('asks the client to retry when the sheet is locked', () => {
    const f = fakes({ lockOk: false });
    expect(server.handleSubmission(payload(), f.svc)).toEqual({ ok: false, error: 'busy' });
    expect(f.rows).toHaveLength(0);
  });
});

describe('doPost', () => {
  it('answers with a JSON server error instead of throwing', () => {
    let output = '';
    const s = loadServer({
      ContentService: {
        MimeType: { JSON: 'json' },
        createTextOutput: (t: string) => {
          output = t;
          return { setMimeType: () => ({}) };
        },
      },
    });
    s.doPost({ postData: { contents: JSON.stringify(payload()) } });
    expect(JSON.parse(output)).toEqual({ ok: false, error: 'server' });
  });
});

describe('confirmationEmail', () => {
  it('escapes HTML in the name', () => {
    const m = server.confirmationEmail('<b>Anna</b>');
    expect(m.htmlBody).toContain('&lt;b&gt;Anna&lt;/b&gt;');
    expect(m.htmlBody).not.toContain('<b>Anna');
  });

  it('promises an answer within 7 days and links Instagram', () => {
    const m = server.confirmationEmail('Anna');
    expect(m.body).toContain('within 7 days');
    expect(m.body).toContain('https://www.instagram.com/saii.wu/');
  });
});

describe('scheduled jobs', () => {
  const date = (iso: string) => vm.runInContext(`new Date(${JSON.stringify(iso)})`, server as vm.Context);

  it('retries queued emails at once and stuck pending ones after 5 minutes', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    expect(server.shouldRetryEmail('queued', '', now)).toBe(true);
    expect(server.shouldRetryEmail('pending', date('2026-12-12T09:59:00Z'), now)).toBe(false);
    expect(server.shouldRetryEmail('pending', date('2026-12-12T09:50:00Z'), now)).toBe(true);
    expect(server.shouldRetryEmail('pending', '', now)).toBe(false);
    expect(server.shouldRetryEmail('sent', date('2026-12-01T00:00:00Z'), now)).toBe(false);
  });

  it('keeps 12 months of applications', () => {
    const cutoff = server.retentionCutoff(new Date('2026-12-11T12:00:00Z'));
    expect(cutoff.toISOString()).toBe('2025-12-11T12:00:00.000Z');
  });
});

describe('tidySheets_', () => {
  function fakeSheet(id: number, name: string, hasData: boolean) {
    return {
      name,
      getSheetId: () => id,
      getLastRow: () => (hasData ? 3 : 0),
      getLastColumn: () => (hasData ? 5 : 0),
    };
  }

  it('drops empty tabs, keeps anything with data, and puts Applications first', () => {
    const server = loadServer();
    const main = fakeSheet(11, 'Applications', true);
    const raw = fakeSheet(12, 'raw', false);
    const sheets = [fakeSheet(0, 'Sheet1', false), main, raw, fakeSheet(13, 'Team notes', true)];
    const deleted: string[] = [];
    let active = '';
    let movedTo = 0;
    const ss = {
      getSheets: () => sheets,
      deleteSheet: (s: { name: string }) => void deleted.push(s.name),
      setActiveSheet: (s: { name: string }) => void (active = s.name),
      moveActiveSheet: (pos: number) => void (movedTo = pos),
    };

    server.tidySheets_(ss, main, raw);

    expect(deleted).toEqual(['Sheet1']);
    expect(active).toBe('Applications');
    expect(movedTo).toBe(1);
  });
});
