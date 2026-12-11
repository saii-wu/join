import type { ErrorCode, FieldKey } from './types';

const MESSAGES: Record<FieldKey, Partial<Record<ErrorCode, string>>> = {
  firstName: { required: 'We need your first name.', too_long: 'Keep it under 60 characters.' },
  lastName: { required: 'We need your last name too.', too_long: 'Keep it under 60 characters.' },
  email: {
    required: 'We need an email to get back to you.',
    invalid: 'That doesn’t look like an email. Check for typos.',
  },
  university: { required: 'Pick your university, or Other.', invalid: 'Pick one from the list.' },
  universityOther: { required: 'Type the name of your university.', too_long: 'Keep it under 120 characters.' },
  level: { required: 'Pick your level.', invalid: 'Pick your level.' },
  semester: { required: 'Pick your semester.', invalid: 'Pick your semester.' },
  linkedin: {
    invalid: 'This should be a linkedin.com link, like linkedin.com/in/yourname.',
    too_long: 'That link is too long.',
  },
  portfolio: {
    invalid: 'That doesn’t look like a link. Try github.com/yourname.',
    too_long: 'That link is too long.',
  },
  experience: {
    required: 'Add a link above, or tell us in a few words what you’ve done.',
    too_short: 'A little more, please: one or two sentences.',
    too_long: 'Keep it under 1,500 characters.',
  },
  interests: {
    required: 'Pick at least one.',
    too_many: 'Two at most.',
    invalid: 'Pick up to two.',
  },
  consent: { required: 'We can’t review your application without this.' },
  impatient: { required: 'You have to be. It’s in our mission.' },
};

export function messageFor(field: FieldKey, code: ErrorCode): string {
  return MESSAGES[field][code] ?? 'Check this answer.';
}
