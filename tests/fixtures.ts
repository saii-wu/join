import type { Answers, FieldErrors } from '../src/types';

export function emptyAnswersFixture(): Answers {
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

export function validAnswers(over: Partial<Answers> = {}): Answers {
  return {
    firstName: 'Anna',
    lastName: 'Huber',
    email: 'Anna.Huber@s.wu.ac.at',
    university: 'WU Vienna',
    universityOther: '',
    level: 'Bachelor',
    semester: '3',
    linkedin: 'linkedin.com/in/anna-huber',
    portfolio: '',
    experience: '',
    interests: ['build'],
    consent: true,
    impatient: true,
    ...over,
  };
}

export interface ValidationCase {
  name: string;
  answers: Answers;
  errors: FieldErrors;
}

/** Run against both the page (src/validate.ts) and the server (apps-script/Code.js). */
export const VALIDATION_CASES: ValidationCase[] = [
  { name: 'LinkedIn only', answers: validAnswers(), errors: {} },
  {
    name: 'text only',
    answers: validAnswers({ linkedin: '', experience: 'Built a RAG chatbot for my student job at a bank.' }),
    errors: {},
  },
  { name: 'GitHub only', answers: validAnswers({ linkedin: '', portfolio: 'github.com/annahuber' }), errors: {} },
  {
    name: 'all three',
    answers: validAnswers({ portfolio: 'https://anna.dev', experience: 'Hackathon winner.' }),
    errors: {},
  },
  { name: 'LinkedIn country subdomain', answers: validAnswers({ linkedin: 'https://at.linkedin.com/in/anna' }), errors: {} },
  { name: 'Other university with name', answers: validAnswers({ university: 'Other', universityOther: 'JKU Linz' }), errors: {} },
  { name: 'Other university without name', answers: validAnswers({ university: 'Other' }), errors: { universityOther: 'required' } },
  { name: 'university not in list', answers: validAnswers({ university: 'Harvard' }), errors: { university: 'invalid' } },
  {
    name: 'nothing filled in',
    answers: emptyAnswersFixture(),
    errors: {
      firstName: 'required',
      lastName: 'required',
      email: 'required',
      university: 'required',
      level: 'required',
      semester: 'required',
      experience: 'required',
      interests: 'required',
      consent: 'required',
      impatient: 'required',
    },
  },
  { name: 'whitespace-only first name', answers: validAnswers({ firstName: '   ' }), errors: { firstName: 'required' } },
  { name: 'name over 60 chars', answers: validAnswers({ lastName: 'a'.repeat(61) }), errors: { lastName: 'too_long' } },
  { name: 'email without TLD', answers: validAnswers({ email: 'anna@wu' }), errors: { email: 'invalid' } },
  { name: 'email with space', answers: validAnswers({ email: 'anna huber@wu.ac.at' }), errors: { email: 'invalid' } },
  { name: 'GitHub link in LinkedIn field', answers: validAnswers({ linkedin: 'github.com/anna' }), errors: { linkedin: 'invalid' } },
  { name: 'script URL in LinkedIn field', answers: validAnswers({ linkedin: 'javascript:alert(1)' }), errors: { linkedin: 'invalid' } },
  {
    name: 'portfolio that is not a link',
    answers: validAnswers({ linkedin: '', portfolio: 'my website' }),
    errors: { portfolio: 'invalid' },
  },
  { name: 'text alone too short', answers: validAnswers({ linkedin: '', experience: 'AI stuff' }), errors: { experience: 'too_short' } },
  { name: 'text too long', answers: validAnswers({ experience: 'x'.repeat(1501) }), errors: { experience: 'too_long' } },
  { name: 'three interests', answers: validAnswers({ interests: ['build', 'teach', 'create'] }), errors: { interests: 'too_many' } },
  { name: 'Not sure plus another', answers: validAnswers({ interests: ['unsure', 'build'] }), errors: { interests: 'invalid' } },
  { name: 'unknown interest', answers: validAnswers({ interests: ['hack'] }), errors: { interests: 'invalid' } },
  { name: 'duplicate interests', answers: validAnswers({ interests: ['build', 'build'] }), errors: { interests: 'invalid' } },
  { name: 'two interests', answers: validAnswers({ interests: ['build', 'teach'] }), errors: {} },
  { name: 'semester 12+', answers: validAnswers({ semester: '12+' }), errors: {} },
  { name: 'semester 13', answers: validAnswers({ semester: '13' }), errors: { semester: 'invalid' } },
  { name: 'level not in list', answers: validAnswers({ level: 'Diploma' }), errors: { level: 'invalid' } },
  { name: 'no consent', answers: validAnswers({ consent: false }), errors: { consent: 'required' } },
  { name: 'not impatient', answers: validAnswers({ impatient: false }), errors: { impatient: 'required' } },
];
