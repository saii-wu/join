import './styles.css';
import { CLUB_EMAIL, ENDPOINT } from './config';
import {
  clearDraft,
  emptyAnswers,
  getStorage,
  hasProgress,
  loadDraft,
  newSubmissionId,
  readSource,
  saveDraft,
  type Draft,
} from './draft';
import { messageFor } from './messages';
import { firstStepWithError, STEPS } from './steps';
import { browserDeps, submitApplication, type SubmitStatus } from './submit';
import type { Answers, FieldErrors, FieldKey, Payload } from './types';
import { cleanText, OPTIONS, pickErrors, toggleInterest, validateAnswers } from './validate';

const INTRO = -1;
const DONE = STEPS.length;
const LAST = STEPS.length - 1;

const TEXT_FIELDS = ['firstName', 'lastName', 'email', 'universityOther', 'linkedin', 'portfolio', 'experience'] as const;
type TextField = (typeof TEXT_FIELDS)[number];
const CHOICE_FIELDS = ['university', 'level', 'semester'] as const;
type ChoiceField = (typeof CHOICE_FIELDS)[number];

const isTextField = (n: string): n is TextField => (TEXT_FIELDS as readonly string[]).includes(n);
const isChoiceField = (n: string): n is ChoiceField => (CHOICE_FIELDS as readonly string[]).includes(n);

/* ---------- DOM ---------- */

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} is missing from index.html`);
  return node as T;
}

const form = el<HTMLFormElement>('form');
const progress = el('progress');
const count = el('count');
const bar = el('bar');
const backBtn = el<HTMLButtonElement>('back');
const nextBtn = el<HTMLButtonElement>('next');
const nextLabel = el('next-label');
const notice = el('notice');
const resume = el('resume');
const resumeText = el('resume-text');
const honeypot = el<HTMLInputElement>('website');
const uniOther = el('uni-other');
const experienceCount = el('experience-count');
const interestCount = el('interest-count');
const doneTitle = el('h-done');
const privacy = el<HTMLDialogElement>('privacy');

function sectionFor(index: number): HTMLElement {
  const id = index === INTRO ? 'intro' : index === DONE ? 'done' : (STEPS[index]?.id ?? 'intro');
  const sec = form.querySelector<HTMLElement>(`[data-step="${id}"]`);
  if (!sec) throw new Error(`step ${id} is missing from index.html`);
  return sec;
}

const allSections = Array.from(form.querySelectorAll<HTMLElement>('[data-step]'));

/* ---------- Options from src/options.json ---------- */

function optionRow(type: 'radio' | 'checkbox', name: string, value: string, label: string, withMark: boolean, extraClass = '') {
  const row = document.createElement('label');
  row.className = `opt ${extraClass}`.trim();
  const input = document.createElement('input');
  input.type = type;
  input.name = name;
  input.value = value;
  const text = document.createElement('span');
  text.className = 'opt-label';
  text.textContent = label;
  row.append(input, text);
  if (withMark) {
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.setAttribute('aria-hidden', 'true');
    row.append(mark);
  }
  return row;
}

el('uni-list').append(...OPTIONS.universities.map((u) => optionRow('radio', 'university', u, u, true)));
el('level-list').append(...OPTIONS.levels.map((l) => optionRow('radio', 'level', l, l, false)));
el('semester-list').append(...OPTIONS.semesters.map((s) => optionRow('radio', 'semester', s, s, false)));
el('interest-list').append(...OPTIONS.interests.map((i) => optionRow('checkbox', 'interests', i.id, i.label, true, 'check')));

const interestInputs = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="interests"]'));

/* ---------- State ---------- */

const storage = getStorage();
const urlSource = readSource(location.search);

function freshDraft(): Draft {
  const now = Date.now();
  return {
    answers: emptyAnswers(),
    step: 0,
    submissionId: newSubmissionId(),
    startedAt: now,
    source: urlSource,
    savedAt: now,
  };
}

let draft: Draft = loadDraft(storage, Date.now()) ?? freshDraft();
if (urlSource) draft.source = urlSource;
let current = INTRO;
let sending = false;
let saveTimer = 0;

function saveNow(): void {
  window.clearTimeout(saveTimer);
  if (current === DONE) return;
  draft.savedAt = Date.now();
  saveDraft(storage, draft);
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 250);
}

/* ---------- Form <-> answers ---------- */

function fillForm(a: Answers): void {
  for (const f of TEXT_FIELDS) {
    const input = form.elements.namedItem(f);
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) input.value = a[f];
  }
  for (const f of CHOICE_FIELDS) {
    form.querySelectorAll<HTMLInputElement>(`input[name="${f}"]`).forEach((r) => {
      r.checked = r.value === a[f];
    });
  }
  el<HTMLInputElement>('consent').checked = a.consent;
  el<HTMLInputElement>('impatient').checked = a.impatient;
  syncInterests();
  syncUniOther(false);
  syncExperienceCount();
}

function syncInterests(): void {
  const selected = draft.answers.interests;
  for (const cb of interestInputs) {
    cb.checked = selected.includes(cb.value);
    cb.disabled = !cb.checked && selected.length >= OPTIONS.maxInterests;
  }
  interestCount.textContent = `${selected.length}/${OPTIONS.maxInterests}`;
}

function syncUniOther(focus: boolean): void {
  const isOther = draft.answers.university === 'Other';
  uniOther.hidden = !isOther;
  if (isOther && focus) el<HTMLInputElement>('universityOther').focus();
}

function syncExperienceCount(): void {
  experienceCount.textContent = `${draft.answers.experience.length}/1500`;
}

function onFieldEvent(e: Event): void {
  const t = e.target;
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
  const name = t.name;
  const a = draft.answers;

  if (isTextField(name)) {
    a[name] = t.value;
    if (name === 'experience') syncExperienceCount();
  } else if (isChoiceField(name) && t instanceof HTMLInputElement) {
    if (!t.checked) return;
    a[name] = t.value;
    if (name === 'university' && e.type === 'change') syncUniOther(true);
  } else if (name === 'interests' && e.type === 'change') {
    a.interests = toggleInterest(a.interests, t.value);
    syncInterests();
  } else if ((name === 'consent' || name === 'impatient') && t instanceof HTMLInputElement) {
    a[name] = t.checked;
  } else {
    return;
  }
  recheckShownErrors();
  scheduleSave();
}

form.addEventListener('input', onFieldEvent);
form.addEventListener('change', onFieldEvent);
form.addEventListener('submit', (e) => e.preventDefault());

/* ---------- Errors ---------- */

const shownErrors = new Set<FieldKey>();

function renderErrors(errors: FieldErrors, fields: readonly FieldKey[]): void {
  for (const f of fields) {
    const code = errors[f];
    const box = form.querySelector(`[data-field="${f}"]`);
    const msg = document.getElementById(`err-${f}`);
    if (msg) msg.textContent = code ? messageFor(f, code) : '';
    box?.classList.toggle('invalid', Boolean(code));
    box?.querySelectorAll('input, textarea').forEach((i) => {
      if (code) i.setAttribute('aria-invalid', 'true');
      else i.removeAttribute('aria-invalid');
    });
    if (code) shownErrors.add(f);
    else shownErrors.delete(f);
  }
}

/** While someone fixes a shown error, clear it as soon as it is fixed. */
function recheckShownErrors(): void {
  if (shownErrors.size === 0) return;
  const fields = Array.from(shownErrors);
  renderErrors(pickErrors(validateAnswers(draft.answers), fields), fields);
}

function focusFirstInvalid(fields: readonly FieldKey[], errors: FieldErrors): void {
  const f = fields.find((x) => errors[x]);
  if (!f) return;
  const box = form.querySelector(`[data-field="${f}"]`);
  const target = box?.querySelector<HTMLElement>('input:not([disabled]), textarea');
  target?.focus({ preventScroll: true });
  box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/* ---------- Navigation ---------- */

const pad2 = (n: number) => String(n).padStart(2, '0');

function updateChrome(): void {
  if (progress.childElementCount !== STEPS.length) {
    progress.replaceChildren(...STEPS.map(() => document.createElement('i')));
  }
  Array.from(progress.children).forEach((b, i) => {
    b.classList.toggle('done', current === DONE || (current > i && current !== INTRO));
    b.classList.toggle('now', current === i);
  });

  if (current >= 0 && current < DONE) {
    count.textContent = `${pad2(current + 1)}/${pad2(STEPS.length)}`;
    count.setAttribute('aria-label', `Question ${current + 1} of ${STEPS.length}`);
  } else {
    count.textContent = current === DONE ? `${pad2(STEPS.length)}/${pad2(STEPS.length)}` : '';
    count.removeAttribute('aria-label');
  }

  bar.hidden = current === DONE;
  backBtn.hidden = current === INTRO || current === DONE;
  if (current === INTRO) nextLabel.textContent = hasProgress(draft.answers) ? 'Continue' : 'Start';
  else if (current === LAST) nextLabel.textContent = 'Send application';
  else nextLabel.textContent = 'Continue';

  if (current === INTRO) updateResume();
}

function updateResume(): void {
  const back = hasProgress(draft.answers);
  resume.hidden = !back;
  if (back) {
    const name = cleanText(draft.answers.firstName);
    resumeText.textContent = name
      ? `Welcome back, ${name}. Your answers are still here.`
      : 'Welcome back. Your answers are still here.';
  }
}

type FocusMode = 'input' | 'heading' | 'none';

function focusStep(index: number, mode: FocusMode): void {
  if (mode === 'none') return;
  const sec = sectionFor(index);
  if (mode === 'input') {
    const inputs = Array.from(sec.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[type="text"], input[type="email"], input[type="url"]'))
      .filter((i) => !i.closest('[hidden]'));
    const target = inputs.find((i) => !i.value) ?? inputs[0];
    if (target) {
      // Called synchronously from the tap so iOS opens the keyboard.
      target.focus({ preventScroll: true });
      return;
    }
  }
  sec.querySelector<HTMLElement>('h1, h2')?.focus({ preventScroll: true });
}

function show(index: number, opts: { push: boolean; dir: 1 | -1; focus: FocusMode }): void {
  current = index;
  const sec = sectionFor(index);
  for (const s of allSections) s.hidden = s !== sec;
  sec.classList.remove('enter', 'enter-back');
  void sec.offsetWidth;
  sec.classList.add(opts.dir < 0 ? 'enter-back' : 'enter');

  if (index >= 0 && index < DONE) draft.step = index;
  hideNotice();
  updateChrome();
  saveNow();

  if (opts.push) {
    const depth = (readHistory()?.depth ?? 0) + 1;
    history.pushState({ step: index, depth }, '');
  }
  window.scrollTo(0, 0);
  focusStep(index, opts.focus);
}

function readHistory(): { step: number; depth: number } | null {
  const s: unknown = history.state;
  if (!s || typeof s !== 'object') return null;
  const { step, depth } = s as { step?: unknown; depth?: unknown };
  return typeof step === 'number' && typeof depth === 'number' ? { step, depth } : null;
}

function next(): void {
  if (sending) return;
  if (current === INTRO) {
    const target = hasProgress(draft.answers) ? Math.min(Math.max(draft.step, 0), LAST) : 0;
    show(target, { push: true, dir: 1, focus: 'input' });
    return;
  }
  const step = STEPS[current];
  if (!step) return;
  const errors = pickErrors(validateAnswers(draft.answers), step.fields);
  renderErrors(errors, step.fields);
  if (Object.keys(errors).length > 0) {
    focusFirstInvalid(step.fields, errors);
    return;
  }
  if (current === LAST) {
    void submit();
    return;
  }
  show(current + 1, { push: true, dir: 1, focus: 'input' });
}

function back(): void {
  if (sending || current === INTRO || current === DONE) return;
  const h = readHistory();
  if (h && h.depth > 0) {
    history.back();
    return;
  }
  const target = current === 0 ? INTRO : current - 1;
  show(target, { push: false, dir: -1, focus: 'heading' });
  history.replaceState({ step: target, depth: 0 }, '');
}

window.addEventListener('popstate', () => {
  const h = readHistory();
  if (current === DONE || sending) {
    // Finished or mid-send: stay put.
    history.pushState({ step: current, depth: (h?.depth ?? 0) + 1 }, '');
    return;
  }
  if (!h) return;
  show(h.step, { push: false, dir: h.step < current ? -1 : 1, focus: 'heading' });
});

nextBtn.addEventListener('click', next);
backBtn.addEventListener('click', back);

form.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const t = e.target;
  if (t instanceof HTMLTextAreaElement || !(t instanceof HTMLInputElement)) return;
  e.preventDefault();
  if (t.type === 'text' || t.type === 'email' || t.type === 'url') {
    const inputs = Array.from(sectionFor(current).querySelectorAll<HTMLInputElement>('input[type="text"], input[type="email"], input[type="url"]'))
      .filter((i) => !i.closest('[hidden]'));
    const after = inputs[inputs.indexOf(t) + 1];
    if (after) {
      after.focus();
      return;
    }
  }
  next();
});

el('restart').addEventListener('click', () => {
  clearDraft(storage);
  draft = freshDraft();
  fillForm(draft.answers);
  renderErrors({}, Array.from(shownErrors));
  updateChrome();
});

/* ---------- Submit ---------- */

function setBusy(busy: boolean): void {
  nextBtn.disabled = busy;
  nextBtn.classList.toggle('is-busy', busy);
  nextBtn.setAttribute('aria-busy', String(busy));
  backBtn.disabled = busy;
  if (busy) nextLabel.textContent = 'Sending';
}

function hideNotice(): void {
  notice.hidden = true;
  notice.replaceChildren();
  notice.classList.remove('is-error');
}

function showNotice(kind: 'info' | 'error', title: string, text: string, withMailFallback = false): void {
  const t = document.createElement('p');
  t.className = 'notice-title';
  t.textContent = title;
  const p = document.createElement('p');
  p.className = 'notice-text';
  p.textContent = text;
  notice.replaceChildren(t, p);
  if (withMailFallback) {
    const actions = document.createElement('p');
    actions.className = 'notice-actions';
    const a = document.createElement('a');
    a.href = mailtoFallback();
    a.textContent = `Still stuck? Send it to ${CLUB_EMAIL}`;
    actions.append(a);
    notice.append(actions);
  }
  notice.classList.toggle('is-error', kind === 'error');
  notice.hidden = false;
}

/** Last resort: the answers as an email the applicant sends themselves. */
function mailtoFallback(): string {
  const a = draft.answers;
  const interests = a.interests
    .map((id) => OPTIONS.interests.find((i) => i.id === id)?.label ?? id)
    .join('; ');
  const lines = [
    `Name: ${a.firstName} ${a.lastName}`,
    `Email: ${a.email}`,
    `University: ${a.university === 'Other' ? a.universityOther : a.university}`,
    `Level: ${a.level}, semester ${a.semester}`,
    `LinkedIn: ${a.linkedin}`,
    `GitHub / portfolio: ${a.portfolio}`,
    `Experience: ${a.experience}`,
    `Wants to do: ${interests}`,
    `Source: ${draft.source || 'direct'}`,
    `ID: ${draft.submissionId}`,
    '',
    'I agree that SAII stores my answers to review my application.',
  ];
  const subject = `SAII application: ${cleanText(a.firstName)} ${cleanText(a.lastName)}`;
  return `mailto:${CLUB_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
}

function onSubmitStatus(status: SubmitStatus): void {
  if (status === 'offline') {
    showNotice('info', 'You’re offline.', 'We’ll send it the moment you’re back online. Keep this page open.');
  } else if (status === 'retrying') {
    showNotice('info', 'The network is slow.', 'Still sending. Your answers are saved on this device.');
  }
}

async function submit(): Promise<void> {
  sending = true;
  setBusy(true);
  hideNotice();
  saveNow();

  const payload: Payload = {
    ...draft.answers,
    submissionId: draft.submissionId,
    source: draft.source || 'direct',
    elapsedMs: Date.now() - draft.startedAt,
    website: honeypot.value,
    privacyVersion: OPTIONS.privacyVersion,
  };

  const result = ENDPOINT
    ? await submitApplication(payload, { endpoint: ENDPOINT, onStatus: onSubmitStatus }, browserDeps())
    : ({ ok: false, kind: 'failed', reason: 'rejected' } as const);

  sending = false;
  setBusy(false);
  updateChrome();

  if (result.ok) {
    onSuccess();
    return;
  }
  if (result.kind === 'validation') {
    const fields = Object.keys(result.fields) as FieldKey[];
    const idx = firstStepWithError(fields);
    const step = STEPS[idx];
    if (step) {
      show(idx, { push: true, dir: -1, focus: 'none' });
      renderErrors(result.fields, step.fields);
      focusFirstInvalid(step.fields, result.fields);
      return;
    }
  }
  if (result.kind === 'rate_limited') {
    showNotice('error', 'Slow down a little.', 'Too many tries with this email. Wait ten minutes, then try again.');
    return;
  }
  nextLabel.textContent = 'Try again';
  showNotice(
    'error',
    'That didn’t go through.',
    'Your answers are saved on this device. Check your connection and tap Try again.',
    true,
  );
}

function onSuccess(): void {
  const name = cleanText(draft.answers.firstName);
  clearDraft(storage);
  doneTitle.textContent = name ? `Got it, ${name}.` : 'Got it.';
  show(DONE, { push: false, dir: 1, focus: 'heading' });
  history.replaceState({ step: DONE, depth: 0 }, '');
  draft = freshDraft();
}

/* ---------- Privacy note ---------- */

el('privacy-open').addEventListener('click', () => {
  if (typeof privacy.showModal === 'function') privacy.showModal();
  else privacy.setAttribute('open', '');
});
el('privacy-close').addEventListener('click', () => privacy.close());
privacy.addEventListener('click', (e) => {
  if (e.target === privacy) privacy.close();
});

/* ---------- Keyboard-safe bottom bar ---------- */

// iOS keeps the layout viewport when the keyboard opens, so a fixed bar would
// sit behind it. Lift the bar by the part of the screen the keyboard covers.
const vv = window.visualViewport;
function placeBar(): void {
  if (!vv) return;
  const covered = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
  bar.style.transform = covered > 1 ? `translate3d(0, ${-covered}px, 0)` : '';
  const active = document.activeElement;
  if (covered > 1 && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
    const r = active.getBoundingClientRect();
    const barTop = bar.getBoundingClientRect().top;
    if (r.bottom > barTop - 12) window.scrollBy({ top: r.bottom - barTop + 24, behavior: 'smooth' });
  }
}
vv?.addEventListener('resize', placeBar);
vv?.addEventListener('scroll', placeBar);

/* ---------- Start ---------- */

window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveNow();
});

// Wake the Apps Script up while the person reads the first screen, so the
// final submit does not pay for a cold start.
if (ENDPOINT) void fetch(ENDPOINT, { method: 'GET', cache: 'no-store' }).catch(() => undefined);

fillForm(draft.answers);
history.replaceState({ step: INTRO, depth: 0 }, '');
show(INTRO, { push: false, dir: 1, focus: 'none' });
