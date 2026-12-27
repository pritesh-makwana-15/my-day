/**
 * My Day sync - paste into the Google Sheet: Extensions > Apps Script.
 * There is no password or secret here. The Client ID is public.
 */
const CLIENT_ID = '870887006025-vrlifh3fi0tc4lae19pt9h80c9p3t3g9.apps.googleusercontent.com';
const ALLOWED_EMAILS = []; // empty = any Google account (each sees only its own rows)

const TAB = 'items';
const HEADERS = ['user', 'collection', 'id', 'rev', 'deleted', 'json', 'savedAt', 'updated'];
const COLLECTIONS = ['projects', 'subjects', 'tasks', 'exams', 'routine', 'habits', 'memos', 'settings'];
const MAX_CELL = 45000;    // a Sheet cell holds 50,000 characters
const MAX_CHANGES = 1000;  // per request

function doGet() {
  return reply({ ok: true, app: 'my-day-sync' });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const user = verify(req.idToken); // checked on EVERY request
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      return reply(sync(user, req));
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return reply({ ok: false, error: String((err && err.message) || err) });
  }
}

/** Ask Google if the login token is real, not expired, and made for this app. */
function verify(token) {
  if (typeof token !== 'string' || !token) throw new Error('login required');
  const res = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('login expired');
  const t = JSON.parse(res.getContentText());
  if (t.aud !== CLIENT_ID) throw new Error('wrong app');
  if (t.iss !== 'accounts.google.com' && t.iss !== 'https://accounts.google.com') throw new Error('wrong issuer');
  if (!(Number(t.exp) * 1000 > Date.now())) throw new Error('login expired');
  if (String(t.email_verified) !== 'true' || !t.sub) throw new Error('email not verified');
  if (ALLOWED_EMAILS.length && ALLOWED_EMAILS.indexOf(t.email) < 0) throw new Error('account not allowed');
  return 'u' + t.sub; // the user id comes from Google, never from the app
}

/** Creates the tab and headers itself. All columns are plain text. */
function sheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TAB);
  if (!sh) {
    sh = ss.insertSheet(TAB);
    sh.getRange(1, 1, sh.getMaxRows(), HEADERS.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/**
 * req.changes = [{collection, id, updated, deleted, data}]
 *   updated = time (ms) the user made this change.
 * One row per item. The newest change wins, item by item, so an older
 * copy can never overwrite a newer one. Deleted items keep their content.
 * req.since = highest rev this device already has.
 */
function sync(user, req) {
  const changes = req.changes || [];
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) throw new Error('too many changes');
  const since = Number(req.since) || 0;

  const sh = sheet();
  const last = sh.getLastRow();
  const rows = last > 1 ? sh.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  const mine = {};
  let top = 0;
  rows.forEach(function (r, i) {
    if (r[0] !== user) return; // never look at other users' rows
    mine[r[1] + '|' + r[2]] = i;
    top = Math.max(top, Number(r[3]) || 0);
  });

  const applied = [], conflicts = [], rejected = [], touched = {}, added = [];
  changes.forEach(function (c) {
    const col = String(c.collection), id = String(c.id);
    if (COLLECTIONS.indexOf(col) < 0 || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/.test(id)) {
      rejected.push({ collection: col, id: id, reason: 'bad item' });
      return;
    }
    const key = col + '|' + id;
    const i = mine[key];
    const old = i === undefined ? null : rows[i];
    // A phone with a wrong clock must not win forever.
    const when = Math.min(Number(c.updated) || 0, Date.now() + 300000);
    if (old && when <= Number(old[7])) {
      conflicts.push(item(old)); // the Sheet copy is as new or newer
      return;
    }
    let json;
    if (c.deleted) {
      json = old ? old[5] : '{}';
    } else {
      // Always starts with "{", so user text can never become a formula.
      if (!c.data || typeof c.data !== 'object' || Array.isArray(c.data)) {
        rejected.push({ collection: col, id: id, reason: 'no data' });
        return;
      }
      json = JSON.stringify(c.data);
    }
    if (json.length > MAX_CELL) {
      rejected.push({ collection: col, id: id, reason: 'too big' });
      return;
    }
    const row = [user, col, id, String(++top), c.deleted ? '1' : '0', json, new Date().toISOString(), String(when)];
    if (old) {
      rows[i] = row;
      touched[i] = true;
    } else {
      mine[key] = rows.length;
      rows.push(row);
      added.push(rows.length - 1);
    }
    applied.push({ collection: col, id: id, rev: top });
  });

  Object.keys(touched).forEach(function (k) {
    const i = Number(k);
    if (added.indexOf(i) < 0) sh.getRange(i + 2, 1, 1, HEADERS.length).setValues([rows[i]]);
  });
  if (added.length) {
    const start = sh.getLastRow() + 1;
    const need = start + added.length - 1 - sh.getMaxRows();
    if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need);
    const range = sh.getRange(start, 1, added.length, HEADERS.length);
    range.setNumberFormat('@');
    range.setValues(added.map(function (i) { return rows[i]; }));
  }

  const out = rows
    .filter(function (r) { return r[0] === user && Number(r[3]) > since; })
    .map(item);
  return { ok: true, rev: top, items: out, applied: applied, conflicts: conflicts, rejected: rejected };
}

function item(r) {
  return { collection: r[1], id: r[2], rev: Number(r[3]), deleted: r[4] === '1', updated: Number(r[7]), data: JSON.parse(r[5]) };
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
