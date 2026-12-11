export interface Answers {
  firstName: string;
  lastName: string;
  email: string;
  university: string;
  universityOther: string;
  level: string;
  semester: string;
  linkedin: string;
  portfolio: string;
  experience: string;
  interests: string[];
  consent: boolean;
  impatient: boolean;
}

export type FieldKey = keyof Answers;

export type ErrorCode = 'required' | 'invalid' | 'too_long' | 'too_short' | 'too_many';

export type FieldErrors = Partial<Record<FieldKey, ErrorCode>>;

/** What the page sends to the Apps Script web app. */
export interface Payload extends Answers {
  submissionId: string;
  source: string;
  elapsedMs: number;
  /** Honeypot: always empty for humans. */
  website: string;
  privacyVersion: string;
}

export interface Options {
  universities: string[];
  levels: string[];
  semesters: string[];
  interests: { id: string; label: string }[];
  maxInterests: number;
  exclusiveInterest: string;
  privacyVersion: string;
}
