import type { FieldKey } from './types';

/** Order of screens. Each lists the fields it validates before moving on. */
export const STEPS = [
  { id: 'name', fields: ['firstName', 'lastName'] },
  { id: 'email', fields: ['email'] },
  { id: 'university', fields: ['university', 'universityOther'] },
  { id: 'level', fields: ['level', 'semester'] },
  { id: 'experience', fields: ['linkedin', 'portfolio', 'experience'] },
  { id: 'interests', fields: ['interests'] },
  { id: 'consent', fields: ['consent', 'impatient'] },
] as const satisfies readonly { id: string; fields: readonly FieldKey[] }[];

export type StepId = (typeof STEPS)[number]['id'];

export function stepIndexOfField(field: FieldKey): number {
  return STEPS.findIndex((s) => (s.fields as readonly FieldKey[]).includes(field));
}

/** First step that has one of the given errors, or -1. */
export function firstStepWithError(fields: readonly FieldKey[]): number {
  const idx = fields.map(stepIndexOfField).filter((i) => i >= 0);
  return idx.length ? Math.min(...idx) : -1;
}
