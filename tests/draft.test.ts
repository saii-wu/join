import { describe, expect, it } from 'vitest';
import { clearDraft, hasProgress, loadDraft, newSubmissionId, readSource, saveDraft, type Draft } from '../src/draft';
import { validAnswers } from './fixtures';

class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  failWrites = false;
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return Array.from(this.m.keys())[i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.m.set(k, v);
  }
}

const NOW = 1_800_000_000_000;

function draft(over: Partial<Draft> = {}): Draft {
  return {
    answers: validAnswers(),
    step: 4,
    submissionId: 'b6f1c2d4-0000-4000-8000-000000000001',
    startedAt: NOW - 60_000,
    source: 'kickoff',
    savedAt: NOW,
    ...over,
  };
}

describe('draft storage', () => {
  it('round-trips a draft', () => {
    const s = new MemoryStorage();
    expect(saveDraft(s, draft())).toBe(true);
    expect(loadDraft(s, NOW + 1000)).toEqual(draft());
  });

  it('forgets drafts older than 30 days', () => {
    const s = new MemoryStorage();
    saveDraft(s, draft());
    expect(loadDraft(s, NOW + 31 * 24 * 3600 * 1000)).toBeNull();
    expect(s.length).toBe(0);
  });

  it('survives corrupted JSON', () => {
    const s = new MemoryStorage();
    s.setItem('saii-join:draft:v1', '{not json');
    expect(loadDraft(s, NOW)).toBeNull();
  });

  it('coerces wrong types instead of crashing', () => {
    const s = new MemoryStorage();
    s.setItem(
      'saii-join:draft:v1',
      JSON.stringify({ ...draft(), step: 'x', answers: { firstName: 5, interests: ['build', 3], consent: 'yes' } }),
    );
    const d = loadDraft(s, NOW);
    expect(d?.step).toBe(0);
    expect(d?.answers.firstName).toBe('');
    expect(d?.answers.interests).toEqual(['build']);
    expect(d?.answers.consent).toBe(false);
  });

  it('reports failed writes instead of throwing', () => {
    const s = new MemoryStorage();
    s.failWrites = true;
    expect(saveDraft(s, draft())).toBe(false);
  });

  it('works without storage at all', () => {
    expect(loadDraft(null, NOW)).toBeNull();
    expect(saveDraft(null, draft())).toBe(false);
    expect(() => clearDraft(null)).not.toThrow();
  });

  it('clears after success', () => {
    const s = new MemoryStorage();
    saveDraft(s, draft());
    clearDraft(s);
    expect(loadDraft(s, NOW)).toBeNull();
  });
});

describe('helpers', () => {
  it('detects progress from the first answers', () => {
    expect(hasProgress({ ...validAnswers(), firstName: '', lastName: '', email: '', university: '' })).toBe(false);
    expect(hasProgress(validAnswers())).toBe(true);
  });

  it('makes unique submission ids the server accepts', () => {
    const a = newSubmissionId();
    const b = newSubmissionId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });

  it.each([
    ['?src=kickoff', 'kickoff'],
    ['?src=IG', 'ig'],
    ['?src=', ''],
    ['?src=%3Cscript%3E', ''],
    ['?src=' + 'a'.repeat(33), ''],
    ['', ''],
  ])('reads source from %s', (search, out) => {
    expect(readSource(search)).toBe(out);
  });
});
