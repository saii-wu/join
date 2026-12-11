/**
 * SAII join form backend.
 *
 * Bound to the "SAII Applications" sheet on the club account and deployed as a
 * web app (execute as owner, anyone can call). The join page POSTs one JSON
 * application as text/plain (no CORS preflight); we validate it, append a row,
 * then send a confirmation email. The row is written before the email so an
 * application is never lost because Gmail failed or the daily quota ran out:
 * unsent emails are marked "queued" and retried by a time trigger.
 */

var CONFIG = {
  SHEET_NAME: 'Applications',
  RAW_SHEET_NAME: 'raw',
  CLUB_EMAIL: 'contactsolutionsaii@gmail.com',
  INSTAGRAM_URL: 'https://www.instagram.com/saii.wu/',
  RETENTION_MONTHS: 12,
  // Humans need longer than this to get through seven screens.
  MIN_FILL_MS: 4000,
  PER_EMAIL_LIMIT: 3,
  PER_EMAIL_WINDOW_S: 600,
  GLOBAL_LIMIT_PER_MIN: 120,
  LOCK_WAIT_MS: 25000,
  MAX_BODY_CHARS: 20000,
  QUEUE_TRIGGER_MINUTES: 10
};

// Internal routing hint for reviewers. Never sent to the page.
var INTEREST_TEAMS = {
  build: 'Labs',
  partners: 'Partners',
  teach: 'Academy',
  create: 'Studio',
  unsure: ''
};

var STATUSES = ['new', 'reviewed', 'proposed team', 'lead call', 'joined', 'pool', 'no'];
var TEAMS = ['Partners', 'Labs', 'Academy', 'Studio'];

var COLUMNS = [
  { key: 'submittedAt', title: 'Submitted at', width: 150 },
  { key: 'status', title: 'Status', width: 120 },
  { key: 'assignedTeam', title: 'Assigned team', width: 120 },
  { key: 'notes', title: 'Notes', width: 220 },
  { key: 'firstName', title: 'First name', width: 120 },
  { key: 'lastName', title: 'Last name', width: 120 },
  { key: 'email', title: 'Email', width: 220 },
  { key: 'university', title: 'University', width: 200 },
  { key: 'level', title: 'Level', width: 90 },
  { key: 'semester', title: 'Semester', width: 80 },
  { key: 'linkedin', title: 'LinkedIn', width: 220 },
  { key: 'portfolio', title: 'GitHub / portfolio', width: 220 },
  { key: 'experience', title: 'Experience (text)', width: 300 },
  { key: 'interests', title: 'Wants to do', width: 280 },
  { key: 'suggestedTeams', title: 'Suggested teams', width: 140 },
  { key: 'source', title: 'Source', width: 100 },
  { key: 'consent', title: 'Consent', width: 140 },
  { key: 'emailStatus', title: 'Confirmation email', width: 150 },
  { key: 'submissionId', title: 'Submission ID', width: 280 }
];

var RAW_COLUMNS = ['Received at', 'Submission ID', 'Payload'];

/* ------------------------------------------------------------------ */
/* Web app entry points                                                */
/* ------------------------------------------------------------------ */

function doGet() {
  // Used by the page as a warm-up ping so the first POST is not a cold start.
  return json_({ ok: true, service: 'saii-join' });
}

function doPost(e) {
  var result;
  try {
    result = handleSubmission(parseBody(e && e.postData ? e.postData.contents : null), services_());
  } catch (err) {
    console.error('doPost failed', err && err.stack ? err.stack : err);
    result = { ok: false, error: 'server' };
  }
  return json_(result);
}

/* ------------------------------------------------------------------ */
/* Core flow (pure apart from the injected services, so it is tested)  */
/* ------------------------------------------------------------------ */

function parseBody(contents) {
  if (typeof contents !== 'string' || contents.length === 0 || contents.length > CONFIG.MAX_BODY_CHARS) {
    return null;
  }
  try {
    var data = JSON.parse(contents);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch (err) {
    return null;
  }
}

/**
 * @param {Object|null} data parsed request body
 * @param {Object} svc { now, cache, lock, store, mail }
 */
function handleSubmission(data, svc) {
  if (!data) return { ok: false, error: 'bad_request' };

  var id = typeof data.submissionId === 'string' ? data.submissionId : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return { ok: false, error: 'bad_request' };

  // Bots: pretend it worked so they have nothing to tune against.
  if (isSpam(data)) return { ok: true, id: id };

  var check = validateApplication(data);
  if (!check.ok) return { ok: false, error: 'validation', fields: check.errors };
  var app = check.value;

  // A retry of something we already stored must succeed without counting
  // against rate limits and without a second row or email.
  if (svc.cache.get('sid:' + id)) return { ok: true, id: id };

  if (!takeRateLimit(svc.cache, app.email, svc.now())) return { ok: false, error: 'rate_limited' };

  if (!svc.lock.tryLock(CONFIG.LOCK_WAIT_MS)) return { ok: false, error: 'busy' };
  var duplicate;
  try {
    duplicate = svc.store.hasSubmission(id);
    if (!duplicate) {
      var now = svc.now();
      svc.store.append(buildRow(app, now), [now, id, JSON.stringify(redactForRaw(data))]);
    }
  } finally {
    svc.lock.releaseLock();
  }
  svc.cache.put('sid:' + id, '1', 21600);
  if (duplicate) return { ok: true, id: id };

  svc.store.setEmailStatus(id, sendConfirmation(svc.mail, app));
  return { ok: true, id: id };
}

function isSpam(data) {
  if (typeof data.website === 'string' && data.website.trim() !== '') return true;
  var elapsed = Number(data.elapsedMs);
  return !isFinite(elapsed) || elapsed < CONFIG.MIN_FILL_MS;
}

function takeRateLimit(cache, email, now) {
  var minuteKey = 'g:' + Math.floor(now.getTime() / 60000);
  var global = Number(cache.get(minuteKey) || 0);
  if (global >= CONFIG.GLOBAL_LIMIT_PER_MIN) return false;

  var emailKey = 'e:' + email;
  var perEmail = Number(cache.get(emailKey) || 0);
  if (perEmail >= CONFIG.PER_EMAIL_LIMIT) return false;

  // CacheService has no atomic increment; a few lost increments under a burst
  // only make the limit slightly looser, which is acceptable here.
  cache.put(minuteKey, String(global + 1), 120);
  cache.put(emailKey, String(perEmail + 1), CONFIG.PER_EMAIL_WINDOW_S);
  return true;
}

/** @returns {string} value for the "Confirmation email" column */
function sendConfirmation(mail, app) {
  try {
    if (mail.getRemainingDailyQuota() < 1) return 'queued';
    var msg = confirmationEmail(app.firstName);
    mail.sendEmail({
      to: app.email,
      subject: msg.subject,
      body: msg.body,
      htmlBody: msg.htmlBody,
      name: 'SAII',
      replyTo: CONFIG.CLUB_EMAIL
    });
    return 'sent';
  } catch (err) {
    var text = String(err && err.message ? err.message : err);
    console.warn('confirmation email failed', text);
    return /invalid email/i.test(text) ? 'failed: invalid address' : 'queued';
  }
}

/* ------------------------------------------------------------------ */
/* Validation (mirrors src/validate.ts; shared fixtures test both)     */
/* ------------------------------------------------------------------ */

var LIMITS = {
  name: 60,
  email: 254,
  universityOther: 120,
  url: 300,
  experience: 1500,
  experienceMinIfAlone: 20
};

function cleanText(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

function cleanMultiline(v) {
  return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';
}

function normalizeUrl(v) {
  var s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  return s;
}

function urlHost(url) {
  var m = /^https?:\/\/([^\/?#\s]+)/i.exec(url);
  return m ? m[1].toLowerCase().replace(/:\d+$/, '') : '';
}

function isHttpUrl(url) {
  if (/\s/.test(url)) return false;
  var host = urlHost(url);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host);
}

function isLinkedInUrl(url) {
  if (!isHttpUrl(url)) return false;
  var host = urlHost(url);
  return host === 'linkedin.com' || /\.linkedin\.com$/.test(host);
}

function isValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= LIMITS.email;
}

/**
 * @returns {{ok: true, value: Object} | {ok: false, errors: Object<string,string>}}
 */
function validateApplication(d) {
  var errors = {};
  var v = {};

  v.firstName = cleanText(d.firstName);
  v.lastName = cleanText(d.lastName);
  if (!v.firstName) errors.firstName = 'required';
  else if (v.firstName.length > LIMITS.name) errors.firstName = 'too_long';
  if (!v.lastName) errors.lastName = 'required';
  else if (v.lastName.length > LIMITS.name) errors.lastName = 'too_long';

  v.email = cleanText(d.email).toLowerCase();
  if (!v.email) errors.email = 'required';
  else if (!isValidEmail(v.email)) errors.email = 'invalid';

  var uni = cleanText(d.university);
  var uniOther = cleanText(d.universityOther);
  if (!uni) errors.university = 'required';
  else if (OPTIONS.universities.indexOf(uni) === -1) errors.university = 'invalid';
  else if (uni === 'Other') {
    if (!uniOther) errors.universityOther = 'required';
    else if (uniOther.length > LIMITS.universityOther) errors.universityOther = 'too_long';
  }
  v.university = uni === 'Other' ? uniOther + ' (other)' : uni;

  v.level = cleanText(d.level);
  if (!v.level) errors.level = 'required';
  else if (OPTIONS.levels.indexOf(v.level) === -1) errors.level = 'invalid';

  v.semester = cleanText(d.semester);
  if (!v.semester) errors.semester = 'required';
  else if (OPTIONS.semesters.indexOf(v.semester) === -1) errors.semester = 'invalid';

  v.linkedin = normalizeUrl(d.linkedin);
  v.portfolio = normalizeUrl(d.portfolio);
  v.experience = cleanMultiline(d.experience);
  if (v.linkedin) {
    if (v.linkedin.length > LIMITS.url) errors.linkedin = 'too_long';
    else if (!isLinkedInUrl(v.linkedin)) errors.linkedin = 'invalid';
  }
  if (v.portfolio) {
    if (v.portfolio.length > LIMITS.url) errors.portfolio = 'too_long';
    else if (!isHttpUrl(v.portfolio)) errors.portfolio = 'invalid';
  }
  if (v.experience.length > LIMITS.experience) errors.experience = 'too_long';
  if (!v.linkedin && !v.portfolio) {
    if (!v.experience) errors.experience = 'required';
    else if (v.experience.length < LIMITS.experienceMinIfAlone) errors.experience = 'too_short';
  }

  var interests = Array.isArray(d.interests) ? d.interests : [];
  var known = OPTIONS.interests.map(function (i) { return i.id; });
  var unique = interests.filter(function (id, i) { return interests.indexOf(id) === i; });
  if (unique.length === 0) errors.interests = 'required';
  else if (unique.length !== interests.length || unique.some(function (id) { return known.indexOf(id) === -1; })) {
    errors.interests = 'invalid';
  } else if (unique.length > OPTIONS.maxInterests) errors.interests = 'too_many';
  else if (unique.length > 1 && unique.indexOf(OPTIONS.exclusiveInterest) !== -1) errors.interests = 'invalid';
  v.interests = unique;

  if (d.consent !== true) errors.consent = 'required';
  if (d.impatient !== true) errors.impatient = 'required';

  v.source = sanitizeSource(d.source);
  v.privacyVersion = cleanText(d.privacyVersion).slice(0, 32) || OPTIONS.privacyVersion;
  v.submissionId = d.submissionId;

  return Object.keys(errors).length ? { ok: false, errors: errors } : { ok: true, value: v };
}

function sanitizeSource(v) {
  var s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[a-z0-9_-]{1,32}$/.test(s) ? s : 'direct';
}

/* ------------------------------------------------------------------ */
/* Rows and email content                                              */
/* ------------------------------------------------------------------ */

// Sheets turns text starting with = + - @ into a formula; a leading
// apostrophe forces plain text and is not shown in the cell.
function sanitizeCell(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

function interestLabels(ids) {
  return ids.map(function (id) {
    for (var i = 0; i < OPTIONS.interests.length; i++) {
      if (OPTIONS.interests[i].id === id) return OPTIONS.interests[i].label;
    }
    return id;
  });
}

function buildRow(app, now) {
  var teams = app.interests
    .map(function (id) { return INTEREST_TEAMS[id] || ''; })
    .filter(function (t) { return t; });
  var values = {
    submittedAt: now,
    status: 'new',
    assignedTeam: '',
    notes: '',
    firstName: app.firstName,
    lastName: app.lastName,
    email: app.email,
    university: app.university,
    level: app.level,
    semester: app.semester,
    linkedin: app.linkedin,
    portfolio: app.portfolio,
    experience: app.experience,
    interests: interestLabels(app.interests).join('; '),
    suggestedTeams: teams.join(', '),
    source: app.source,
    consent: 'yes (privacy note ' + app.privacyVersion + ')',
    emailStatus: 'pending',
    submissionId: app.submissionId
  };
  return COLUMNS.map(function (c) { return sanitizeCell(values[c.key]); });
}

// The raw backup keeps what the person typed, minus the bot trap.
function redactForRaw(data) {
  var copy = {};
  Object.keys(data).forEach(function (k) {
    if (k !== 'website') copy[k] = data[k];
  });
  return copy;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function confirmationEmail(firstName) {
  var name = cleanText(firstName).slice(0, LIMITS.name);
  var subject = 'Got it, ' + name + '. Your SAII application is in.';
  var body = [
    'Hi ' + name + ',',
    '',
    'thanks for applying to SAII. Your application is in.',
    '',
    'Every week the Academy team goes through new applications and matches people with a team. You will hear from us within 7 days.',
    '',
    'Until then, see what we are up to: ' + CONFIG.INSTAGRAM_URL,
    '',
    'SAII, the AI club at WU Vienna',
    '',
    'You get this email because you applied to SAII. Want your data deleted? Just reply to this email.'
  ].join('\n');
  var safe = escapeHtml(name);
  var htmlBody =
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif;color:#0B0C10;font-size:16px;line-height:1.5;max-width:520px">' +
    '<p style="font-size:22px;font-weight:600;letter-spacing:-0.02em;margin:0 0 16px">Got it, ' + safe + '.</p>' +
    '<p style="margin:0 0 12px">Thanks for applying to SAII. Your application is in.</p>' +
    '<p style="margin:0 0 12px">Every week the Academy team goes through new applications and matches people with a team. You will hear from us <strong>within 7 days</strong>.</p>' +
    '<p style="margin:0 0 24px">Until then, see what we are up to on <a href="' + CONFIG.INSTAGRAM_URL + '" style="color:#3D3BF3">Instagram</a>.</p>' +
    '<p style="margin:0;color:#55575F;font-size:14px">SAII, the AI club at WU Vienna<br>You get this email because you applied to SAII. Want your data deleted? Just reply to this email.</p>' +
    '</div>';
  return { subject: subject, body: body, htmlBody: htmlBody };
}

/* ------------------------------------------------------------------ */
/* Google services                                                     */
/* ------------------------------------------------------------------ */

function services_() {
  return {
    now: function () { return new Date(); },
    cache: CacheService.getScriptCache(),
    lock: LockService.getScriptLock(),
    store: sheetStore_(),
    mail: MailApp
  };
}

function spreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function colIndex_(key) {
  for (var i = 0; i < COLUMNS.length; i++) if (COLUMNS[i].key === key) return i + 1;
  throw new Error('unknown column ' + key);
}

function sheetStore_() {
  var ss = spreadsheet_();
  var sheet = ensureSheet_(ss, CONFIG.SHEET_NAME, COLUMNS.map(function (c) { return c.title; }));
  var raw = ensureSheet_(ss, CONFIG.RAW_SHEET_NAME, RAW_COLUMNS);
  var idCol = colIndex_('submissionId');

  function findRow(id) {
    var last = sheet.getLastRow();
    if (last < 2) return 0;
    var cell = sheet.getRange(2, idCol, last - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
    return cell ? cell.getRow() : 0;
  }

  return {
    hasSubmission: function (id) { return findRow(id) > 0; },
    append: function (row, rawRow) {
      sheet.appendRow(row);
      raw.appendRow(rawRow);
      SpreadsheetApp.flush();
    },
    setEmailStatus: function (id, status) {
      var r = findRow(id);
      if (r) sheet.getRange(r, colIndex_('emailStatus')).setValue(status);
    }
  };
}

function ensureSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Drops the empty tab Google adds to a new spreadsheet and puts Applications first. */
function tidySheets_(ss, main, raw) {
  ss.getSheets().forEach(function (s) {
    var ours = s.getSheetId() === main.getSheetId() || s.getSheetId() === raw.getSheetId();
    if (!ours && s.getLastRow() === 0 && s.getLastColumn() === 0) ss.deleteSheet(s);
  });
  ss.setActiveSheet(main);
  ss.moveActiveSheet(1);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* Setup and scheduled jobs                                            */
/* ------------------------------------------------------------------ */

/** Run once from the editor: formats the sheet and installs triggers. Safe to re-run. */
function setup() {
  var ss = spreadsheet_();
  ss.setSpreadsheetTimeZone('Europe/Vienna');
  var sheet = ensureSheet_(ss, CONFIG.SHEET_NAME, COLUMNS.map(function (c) { return c.title; }));
  var raw = ensureSheet_(ss, CONFIG.RAW_SHEET_NAME, RAW_COLUMNS);

  COLUMNS.forEach(function (c, i) { sheet.setColumnWidth(i + 1, c.width); });
  var rows = sheet.getMaxRows() - 1;
  sheet.getRange(2, colIndex_('submittedAt'), rows, 1).setNumberFormat('yyyy-mm-dd hh:mm');
  sheet.getRange(2, colIndex_('status'), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(false).build()
  );
  sheet.getRange(2, colIndex_('assignedTeam'), rows, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(TEAMS, true).setAllowInvalid(false).build()
  );
  sheet.getRange(1, 1, 1, COLUMNS.length).setBackground('#0B0C10').setFontColor('#FFFFFF');
  tidySheets_(ss, sheet, raw);
  raw.hideSheet();

  var wanted = { processEmailQueue: true, purgeOld: true };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (wanted[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processEmailQueue').timeBased().everyMinutes(CONFIG.QUEUE_TRIGGER_MINUTES).create();
  ScriptApp.newTrigger('purgeOld').timeBased().everyDays(1).atHour(3).create();
}

/** Sends confirmation emails that were queued (quota hit or Gmail error). */
function processEmailQueue() {
  var sheet = spreadsheet_().getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return;
  var n = sheet.getLastRow() - 1;
  var statusCol = colIndex_('emailStatus');
  var statuses = sheet.getRange(2, statusCol, n, 1).getValues();
  var submitted = sheet.getRange(2, colIndex_('submittedAt'), n, 1).getValues();
  var firstNames = sheet.getRange(2, colIndex_('firstName'), n, 1).getValues();
  var emails = sheet.getRange(2, colIndex_('email'), n, 1).getValues();
  var now = new Date();
  for (var i = 0; i < n; i++) {
    if (!shouldRetryEmail(statuses[i][0], submitted[i][0], now)) continue;
    if (MailApp.getRemainingDailyQuota() < 1) return;
    var result = sendConfirmation(MailApp, { firstName: String(firstNames[i][0]), email: String(emails[i][0]) });
    sheet.getRange(i + 2, statusCol).setValue(result);
  }
}

/**
 * "queued" rows are retried right away. "pending" means the request died
 * between writing the row and sending; wait a few minutes so we do not race a
 * request that is still sending and email the person twice.
 */
function shouldRetryEmail(status, submittedAt, now) {
  if (status === 'queued') return true;
  if (status !== 'pending') return false;
  return isDate_(submittedAt) && now.getTime() - submittedAt.getTime() > 5 * 60000;
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}

/** Deletes applications older than the retention period, keeping people who joined. */
function purgeOld() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(CONFIG.LOCK_WAIT_MS)) return;
  try {
    var ss = spreadsheet_();
    var cutoff = retentionCutoff(new Date());
    deleteOldRows_(ss.getSheetByName(CONFIG.SHEET_NAME), cutoff, colIndex_('status'));
    deleteOldRows_(ss.getSheetByName(CONFIG.RAW_SHEET_NAME), cutoff, 0);
  } finally {
    lock.releaseLock();
  }
}

function retentionCutoff(now) {
  var d = new Date(now.getTime());
  d.setMonth(d.getMonth() - CONFIG.RETENTION_MONTHS);
  return d;
}

function deleteOldRows_(sheet, cutoff, statusCol) {
  if (!sheet || sheet.getLastRow() < 2) return;
  var n = sheet.getLastRow() - 1;
  var dates = sheet.getRange(2, 1, n, 1).getValues();
  var statuses = statusCol ? sheet.getRange(2, statusCol, n, 1).getValues() : null;
  for (var i = n - 1; i >= 0; i--) {
    var when = dates[i][0];
    var keep = statuses && statuses[i][0] === 'joined';
    if (isDate_(when) && when < cutoff && !keep) sheet.deleteRow(i + 2);
  }
}
