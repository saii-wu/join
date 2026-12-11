import { describe, expect, it } from 'vitest';
import { STEPS, firstStepWithError } from '../src/steps';
import type { FieldKey } from '../src/types';
import { isLinkedInUrl, normalizeUrl, pickErrors, toggleInterest, validateAnswers } from '../src/validate';
import { VALIDATION_CASES, validAnswers } from './fixtures';

describe('validateAnswers (shared cases)', () => {
  for (const c of VALIDATION_CASES) {
    it(c.name, () => {
      expect(validateAnswers(c.answers)).toEqual(c.errors);
    });
  }
});

describe('normalizeUrl', () => {
  it.each([
    ['linkedin.com/in/anna', 'https://linkedin.com/in/anna'],
    ['  https://github.com/anna ', 'https://github.com/anna'],
    ['http://anna.dev', 'http://anna.dev'],
    ['//anna.dev', 'https://anna.dev'],
    ['', ''],
  ])('%s -> %s', (input, out) => {
    expect(normalizeUrl(input)).toBe(out);
  });
});

describe('isLinkedInUrl', () => {
  it('rejects look-alike hosts', () => {
    expect(isLinkedInUrl('https://linkedin.com.evil.io/in/anna')).toBe(false);
    expect(isLinkedInUrl('https://notlinkedin.com/in/anna')).toBe(false);
    expect(isLinkedInUrl('https://www.linkedin.com/in/anna')).toBe(true);
  });
});

describe('toggleInterest', () => {
  it('adds and removes', () => {
    expect(toggleInterest([], 'build')).toEqual(['build']);
    expect(toggleInterest(['build'], 'build')).toEqual([]);
  });

  it('stops at two', () => {
    expect(toggleInterest(['build', 'teach'], 'create')).toEqual(['build', 'teach']);
  });

  it('makes "Not sure yet" exclusive both ways', () => {
    expect(toggleInterest(['build', 'teach'], 'unsure')).toEqual(['unsure']);
    expect(toggleInterest(['unsure'], 'build')).toEqual(['build']);
  });
});

describe('steps', () => {
  it('cover every field exactly once', () => {
    const fields = STEPS.flatMap((s) => [...s.fields]) as FieldKey[];
    expect(new Set(fields).size).toBe(fields.length);
    expect(new Set(fields)).toEqual(new Set(Object.keys(validAnswers())));
  });

  it('jump back to the earliest step with a server error', () => {
    expect(firstStepWithError(['interests', 'email'])).toBe(1);
    expect(firstStepWithError([])).toBe(-1);
  });

  it('validate only their own fields', () => {
    const errors = validateAnswers(validAnswers({ email: 'x', consent: false }));
    expect(pickErrors(errors, STEPS[1].fields)).toEqual({ email: 'invalid' });
    expect(pickErrors(errors, STEPS[0].fields)).toEqual({});
  });
});
