/**
 * My Day sync - paste into the Google Sheet: Extensions > Apps Script.
 * There is no password or secret here. The Client ID is public.
 * Google sign-in happens once; the app then gets a 7-day session from this script.
 */
const CLIENT_ID = '870887006025-vrlifh3fi0tc4lae19pt9h80c9p3t3g9.apps.googleusercontent.com';
// Only these Gmail addresses may sync. Empty = nobody.
const ALLOWED_EMAILS = []; // e.g. ['name@gmail.com']

const TAB = 'items';
const HEADERS = ['user', 'collection', 'id', 'rev', 'deleted', 'json', 'savedAt', 'updated'];
const COLLECTIONS = ['projects', 'subjects', 'tasks', 'exams', 'routine', 'habits', 'memos', 'settings'];
const MAX_CELL = 45000;    // a Sheet cell holds 50,000 characters
const MAX_CHANGES = 1000;  // per request
const SESSION_DAYS = 7;

function doGet() {
  return reply({ ok: true, app: 'my-day-sync' });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const lock = LockService.getScriptLock();
    if (req.action === 'login') {
      const who = verify(req.idToken); // the only place a Google token is accepted
      lock.waitLock(20000);
      try {
        return reply(login(who));
      } finally {
        lock.releaseLock();
      }
    }
    lock.waitLock(20000);
    try {
      const user = session(req.session); // checked on EVERY request
      if (req.action === 'logout') return reply(logout(user, req.session, false));
      if (req.action === 'logoutAll') return reply(logout(user, req.session, true));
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
  if (!allowed(t.email)) throw new Error('account not allowed');
  return { user: 'u' + t.sub, email: t.email }; // both come from Google, never from the app
}

function allowed(email) {
  const e = String(email || '').toLowerCase();
  return ALLOWED_EMAILS.some(function (a) { return String(a).toLowerCase() === e; });
}

/*
 * Sessions live in Script Properties: only this script (and its editors) can read them.
 * Only a hash of each token is kept, with the user id and the expiry time.
 */
function hash(token) {
  return 's_' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
}

function login(who) {
  const store = PropertiesService.getScriptProperties();
  const all = store.getProperties();
  Object.keys(all).forEach(function (k) { // tidy away expired sessions
    if (k.indexOf('s_') === 0 && !(JSON.parse(all[k]).exp > Date.now())) store.deleteProperty(k);
  });
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); // random
  const exp = Date.now() + SESSION_DAYS * 86400000;
  store.setProperty(hash(token), JSON.stringify({ user: who.user, email: who.email, exp: exp }));
  return { ok: true, session: token, exp: exp };
}

/** The user id of a valid session. The app never says who it is. */
function session(token) {
  if (typeof token !== 'string' || !token) throw new Error('login required');
  const store = PropertiesService.getScriptProperties();
  const key = hash(token);
  const saved = store.getProperty(key);
  if (!saved) throw new Error('login required');
  const s = JSON.parse(saved);
  if (!(s.exp > Date.now())) {
    store.deleteProperty(key);
    throw new Error('login expired');
  }
  if (!allowed(s.email)) throw new Error('account not allowed'); // checked on every request
  return s.user;
}

/** Ends this session, or every session of this user. */
function logout(user, token, everywhere) {
  const store = PropertiesService.getScriptProperties();
  if (!everywhere) {
    store.deleteProperty(hash(token));
  } else {
    const all = store.getProperties();
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('s_') === 0 && JSON.parse(all[k]).user === user) store.deleteProperty(k);
    });
  }
  return { ok: true };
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
