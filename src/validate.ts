// Client-side validation. Mirrors validateApplication() in apps-script/Code.js;
// tests/fixtures.ts runs the same cases against both so they cannot drift.
import optionsJson from './options.json';
import type { Answers, FieldErrors, FieldKey, Options } from './types';

export const OPTIONS: Options = optionsJson;

export const LIMITS = {
  name: 60,
  email: 254,
  universityOther: 120,
  url: 300,
  experience: 1500,
  experienceMinIfAlone: 20,
} as const;

export function cleanText(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

export function cleanMultiline(v: unknown): string {
  return typeof v === 'string'
    ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    : '';
}

export function normalizeUrl(v: unknown): string {
  let s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  return s;
}

function urlHost(url: string): string {
  const m = /^https?:\/\/([^/?#\s]+)/i.exec(url);
  return (m?.[1] ?? '').toLowerCase().replace(/:\d+$/, '');
}

export function isHttpUrl(url: string): boolean {
  if (/\s/.test(url)) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(urlHost(url));
}

export function isLinkedInUrl(url: string): boolean {
  if (!isHttpUrl(url)) return false;
  const host = urlHost(url);
  return host === 'linkedin.com' || host.endsWith('.linkedin.com');
}

export function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= LIMITS.email;
}

export function validateAnswers(a: Answers): FieldErrors {
  const errors: FieldErrors = {};

  const firstName = cleanText(a.firstName);
  const lastName = cleanText(a.lastName);
  if (!firstName) errors.firstName = 'required';
  else if (firstName.length > LIMITS.name) errors.firstName = 'too_long';
  if (!lastName) errors.lastName = 'required';
  else if (lastName.length > LIMITS.name) errors.lastName = 'too_long';

  const email = cleanText(a.email).toLowerCase();
  if (!email) errors.email = 'required';
  else if (!isValidEmail(email)) errors.email = 'invalid';

  const uni = cleanText(a.university);
  const uniOther = cleanText(a.universityOther);
  if (!uni) errors.university = 'required';
  else if (!OPTIONS.universities.includes(uni)) errors.university = 'invalid';
  else if (uni === 'Other') {
    if (!uniOther) errors.universityOther = 'required';
    else if (uniOther.length > LIMITS.universityOther) errors.universityOther = 'too_long';
  }

  const level = cleanText(a.level);
  if (!level) errors.level = 'required';
  else if (!OPTIONS.levels.includes(level)) errors.level = 'invalid';

  const semester = cleanText(a.semester);
  if (!semester) errors.semester = 'required';
  else if (!OPTIONS.semesters.includes(semester)) errors.semester = 'invalid';

  const linkedin = normalizeUrl(a.linkedin);
  const portfolio = normalizeUrl(a.portfolio);
  const experience = cleanMultiline(a.experience);
  if (linkedin) {
    if (linkedin.length > LIMITS.url) errors.linkedin = 'too_long';
    else if (!isLinkedInUrl(linkedin)) errors.linkedin = 'invalid';
  }
  if (portfolio) {
    if (portfolio.length > LIMITS.url) errors.portfolio = 'too_long';
    else if (!isHttpUrl(portfolio)) errors.portfolio = 'invalid';
  }
  if (experience.length > LIMITS.experience) errors.experience = 'too_long';
  if (!linkedin && !portfolio) {
    if (!experience) errors.experience = 'required';
    else if (experience.length < LIMITS.experienceMinIfAlone) errors.experience = 'too_short';
  }

  const interests = Array.isArray(a.interests) ? a.interests : [];
  const known = OPTIONS.interests.map((i) => i.id);
  const unique = interests.filter((id, i) => interests.indexOf(id) === i);
  if (unique.length === 0) errors.interests = 'required';
  else if (unique.length !== interests.length || unique.some((id) => !known.includes(id))) {
    errors.interests = 'invalid';
  } else if (unique.length > OPTIONS.maxInterests) errors.interests = 'too_many';
  else if (unique.length > 1 && unique.includes(OPTIONS.exclusiveInterest)) errors.interests = 'invalid';

  if (a.consent !== true) errors.consent = 'required';
  if (a.impatient !== true) errors.impatient = 'required';

  return errors;
}

export function pickErrors(errors: FieldErrors, fields: readonly FieldKey[]): FieldErrors {
  const out: FieldErrors = {};
  for (const f of fields) if (errors[f]) out[f] = errors[f];
  return out;
}

/**
 * Toggling an interest: "Not sure yet" excludes the rest, and at most
 * maxInterests may be picked. Returns the new selection.
 */
export function toggleInterest(current: readonly string[], id: string): string[] {
  if (current.includes(id)) return current.filter((x) => x !== id);
  if (id === OPTIONS.exclusiveInterest) return [id];
  const rest = current.filter((x) => x !== OPTIONS.exclusiveInterest);
  if (rest.length >= OPTIONS.maxInterests) return rest;
  return [...rest, id];
}
