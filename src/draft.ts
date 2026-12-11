// Keeps unfinished answers on the device so a reload, a dead battery or a lost
// connection never costs the applicant their answers. Cleared after success.
import type { Answers } from './types';

const KEY = 'saii-join:draft:v1';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface Draft {
  answers: Answers;
  step: number;
  submissionId: string;
  startedAt: number;
  source: string;
  savedAt: number;
}

export function emptyAnswers(): Answers {
  return {
    firstName: '',
    lastName: '',
    email: '',
    university: '',
    universityOther: '',
    level: '',
    semester: '',
    linkedin: '',
    portfolio: '',
    experience: '',
    interests: [],
    consent: false,
    impatient: false,
  };
}

/** Storage can be missing or throw (private mode, disabled cookies, quota). */
export function getStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = KEY + ':probe';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function coerceAnswers(raw: unknown): Answers {
  const a = emptyAnswers();
  if (!raw || typeof raw !== 'object') return a;
  const r = raw as Record<string, unknown>;
  a.firstName = str(r.firstName);
  a.lastName = str(r.lastName);
  a.email = str(r.email);
  a.university = str(r.university);
  a.universityOther = str(r.universityOther);
  a.level = str(r.level);
  a.semester = str(r.semester);
  a.linkedin = str(r.linkedin);
  a.portfolio = str(r.portfolio);
  a.experience = str(r.experience);
  a.interests = Array.isArray(r.interests) ? r.interests.filter((x): x is string => typeof x === 'string') : [];
  a.consent = r.consent === true;
  a.impatient = r.impatient === true;
  return a;
}

export function loadDraft(storage: Storage | null, now: number): Draft | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    const savedAt = Number(d.savedAt);
    if (!Number.isFinite(savedAt) || now - savedAt > TTL_MS) {
      clearDraft(storage);
      return null;
    }
    const submissionId = str(d.submissionId);
    const startedAt = Number(d.startedAt);
    if (!submissionId || !Number.isFinite(startedAt)) return null;
    const step = Number(d.step);
    return {
      answers: coerceAnswers(d.answers),
      step: Number.isInteger(step) && step >= 0 ? step : 0,
      submissionId,
      startedAt,
      source: str(d.source),
      savedAt,
    };
  } catch {
    clearDraft(storage);
    return null;
  }
}

export function saveDraft(storage: Storage | null, draft: Draft): boolean {
  if (!storage) return false;
  try {
    storage.setItem(KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: Storage | null): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // Nothing to do: the draft expires on its own.
  }
}

export function hasProgress(a: Answers): boolean {
  return Boolean(a.firstName || a.lastName || a.email || a.university);
}

export function newSubmissionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** `?src=kickoff` style source tag. Same rule as the server's sanitizeSource. */
export function readSource(search: string): string {
  const v = new URLSearchParams(search).get('src');
  const s = v ? v.trim().toLowerCase() : '';
  return /^[a-z0-9_-]{1,32}$/.test(s) ? s : '';
}
