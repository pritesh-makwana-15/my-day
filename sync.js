'use strict';
/* Two-way sync between this browser (IndexedDB) and a private Google Sheet.
   Every change is saved in the browser first. Nothing here is a password or secret. */
window.Sync = (() => {
  const CLIENT_ID = '870887006025-vrlifh3fi0tc4lae19pt9h80c9p3t3g9.apps.googleusercontent.com';
  const URL_EXEC = 'https://script.google.com/macros/s/AKfycbzEBUiSwbCiASXSbPDcHnLAHLa0jfdxYAstfQdMaSyf90mf_20pPTIOD2HhFiAuT-YHoA/exec';
  const BATCH = 400;

  /* state (IndexedDB key "sync"):
     user {sub,email}, session, exp, owned, linked, since, last,
     items {"collection|id": {j: content, u: updated, p: 1 if not sent, d: 1 if deleted}} */
  let state = null, error = '', running = false, again = false, timer = 0, gsi = null;
  let announce = false, hideAt = 0, hideTimer = 0;   // the line under the header

  const readState = async () => (state = await get('sync') || null);
  const writeState = () => put('sync', state);
  const removeKey = key => new Promise((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => res();
    tx.onabort = () => rej(tx.error);
  });
  /* One job at a time, also across two open tabs. */
  let chain = Promise.resolve();
  const locked = job => {
    if (navigator.locks) return navigator.locks.request('my-day-sync', job);
    const run = chain.then(job);
    chain = run.catch(() => {});
    return run;
  };

  /* ---------- the app data as separate items ---------- */
  /* Same content gives the same text, whatever order the fields are in. */
  const canon = value => JSON.stringify(value, (k, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);
  function flatten(d) {
    const out = new Map();
    for (const list of LISTS) {
      for (const x of d[list]) out.set(list + '|' + x.id, canon(clean[list](x)));
      out.set('settings|order_' + list, canon({ids: d[list].map(x => x.id)}));
    }
    out.set('settings|main', canon({name: d.name, title: d.title, theme: d.theme}));
    return out;
  }
  /* Rows written by an older app (subjects, exams, routine, task types) are converted on the way in. */
  const OLD_LISTS = ['subjects', 'exams', 'routine'];
  function converted(items) {
    const isOld = it => !it.deleted && (OLD_LISTS.includes(it.collection) || (it.collection === 'tasks' && (it.data.type !== undefined || it.data.subjectId)));
    if (!items.some(isOld)) return items;
    const live = c => items.filter(it => !it.deleted && it.collection === c).map(it => ({...it.data, id: it.id}));
    const coming = live('projects'), have = new Set(coming.map(p => p.id));
    const up = upgrade({app: 'exam-tracker', version: 2, projects: [...coming, ...data.projects.filter(p => !have.has(p.id))],
      subjects: live('subjects'), tasks: live('tasks'), exams: live('exams'), routine: live('routine')});
    const made = new Map(up.tasks.map(t => [t.id, t])), seen = new Set();
    const out = items.map(it => {
      if (it.deleted) return it;
      if (it.collection === 'tasks') { seen.add(it.id); return {...it, data: made.get(it.id)}; }
      return it;
    });
    for (const it of items) if (it.collection === 'tasks') seen.add(it.id);
    for (const t of up.tasks) {
      if (seen.has(t.id)) continue;
      const mine = data.tasks.find(x => x.id === t.id);
      if (!mine) out.push({collection: 'tasks', id: t.id, data: t});
      else for (const s of t.subtasks ?? []) if (!mine.subtasks.some(x => x.id === s.id)) mine.subtasks.push(clean.tasks({subtasks: [s]}).subtasks[0]);
    }
    /* a project that gained a tab (or was needed) */
    for (const p of up.projects) {
      const old = out.find(it => it.collection === 'projects' && it.id === p.id && !it.deleted);
      if (old) old.data = p;
      else if ((p.tabs?.length ?? 0) !== (project(p.id)?.tabs?.length ?? 0) || !project(p.id)) out.push({collection: 'projects', id: p.id, data: p});
    }
    return out;
  }
  /* Puts changes from the Sheet into the app data. */
  function apply(items) {
    items = converted(items);
    const orders = [];
    for (const it of items) {
      if (it.collection === 'settings') {
        if (it.deleted) continue;
        if (it.id === 'main') {
          data.name = str(it.data.name);
          data.title = str(it.data.title, 'My Day');
          data.theme = ['auto', 'light', 'dark'].includes(it.data.theme) ? it.data.theme : 'auto';
        } else if (it.id.startsWith('order_')) orders.push(it);
        continue;
      }
      if (!LISTS.includes(it.collection)) continue;
      const list = data[it.collection], i = list.findIndex(x => x.id === it.id);
      if (it.deleted) { if (i >= 0) list.splice(i, 1); continue; }
      const item = clean[it.collection]({...it.data, id: it.id});
      if (i >= 0) list[i] = item; else list.push(item);
    }
    for (const o of orders) {
      const name = o.id.slice(6);
      if (!LISTS.includes(name) || !Array.isArray(o.data.ids)) continue;
      const pos = new Map(o.data.ids.map((id, i) => [id, i]));
      data[name].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
    }
  }
  /* Notes what changed since the last look. This is the offline queue.
     Right after the upgrade, converted items are stamped only just newer than what they came from,
     so a later edit made on another device is never overwritten. */
  function diff() {
    const now = flatten(data), time = Date.now(), upgrading = state.v !== VERSION;
    let changed = upgrading;
    for (const [key, j] of now) {
      const old = state.items[key];
      if (!old || old.d || old.j !== j) {
        /* a converted item is sent as very old, so a copy already in the account wins */
        const u = !old && /^tasks\|t[ier]_/.test(key) ? 1 : upgrading && old && !old.d ? old.u + 1 : time;
        state.items[key] = {j, u, p: 1};
        changed = true;
      }
    }
    for (const [key, old] of Object.entries(state.items)) {
      if (!now.has(key) && !old.d) { state.items[key] = {j: '{}', u: upgrading && GONE.test(key) ? old.u + 1 : time, p: 1, d: 1}; changed = true; }
    }
    state.v = VERSION;
    return changed;
  }
  /* rows the upgrade itself removes */
  const GONE = /^(subjects|exams|routine)\||^settings\|order_(subjects|exams|routine)$/;
  const waiting = () => state ? Object.values(state.items).filter(x => x.p).length : 0;

  /* Empty, or only the starter data nobody has touched. */
  function untouched(d) {
    if (d.trash.length) return false;
    if (LISTS.every(k => !d[k].length)) return true;
    const start = defaults();
    return LISTS.every(k => JSON.stringify(d[k]) === JSON.stringify(start[k]));
  }
  const blank = () => normalize({app: 'exam-tracker', version: VERSION, title: 'My Day', theme: data.theme,
    projects: [], tasks: [], habits: [], memos: []});

  /* ---------- Google sign-in ---------- */
  /* "token" (a Google token) is only used while the Sheet still runs the old script. */
  const signedIn = () => !!(state && (state.session || state.token) && state.exp > Date.now() + 30000);
  const decode = token => {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), c => c.charCodeAt(0))));
  };
  function loadGoogle() {
    gsi ??= new Promise((res, rej) => {
      const ready = () => {
        google.accounts.id.initialize({client_id: CLIENT_ID, callback: r => signIn(r.credential)});
        res();
      };
      if (window.google?.accounts?.id) return ready();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.onload = ready;
      s.onerror = () => { gsi = null; s.remove(); rej(new Error('offline')); };
      document.head.append(s);
    });
    return gsi;
  }
  /* Draws Google's own button wherever the screen has room for it. */
  function drawButton(box = document.querySelector('#gsibtn')) {
    if (!box || box.childElementCount) return;
    loadGoogle().then(() => {
      if (box.isConnected && !box.childElementCount)
        google.accounts.id.renderButton(box, {theme: 'outline', size: 'large', text: 'signin_with', width: Math.max(200, Math.min(400, box.clientWidth || 260))});
    }).catch(() => { box.textContent = 'Connect to the internet to sign in.'; });
  }

  async function signIn(token) {
    let who;
    try { who = decode(token); } catch { return toast('Sign in did not work'); }
    if (document.querySelector('#gsidlg')) document.querySelector('#dlg').close();
    await locked(async () => {
      await readState();
      if (state?.user && state.user.sub !== who.sub) {
        /* Another account: the first one's data is put away before anything else happens. */
        if (!await ask('Switch account?', 'This device has the data of ' + state.user.email + '.\nIt will be hidden and comes back when that account signs in again.', [['yes', 'Switch']])) return;
        await hide(true);
      }
      if (!state) {
        const stash = await get('stash-' + who.sub);
        if (stash) {                       // this person signed out here before
          await keepCopy();
          data = normalize(JSON.parse(stash.data));
          state = stash.state;
          await save();
          for (const [key, value] of Object.entries(stash.copies ?? {})) await put(key, value);
          await removeKey('stash-' + who.sub);
        } else state = {user: {sub: who.sub, email: who.email}, linked: false, since: 0, items: {}, v: VERSION};
      }
      error = '';
      try {
        const out = await call({action: 'login', idToken: token});
        state.session = out.session || '';
        state.token = out.session ? '' : token;       // old script: no sessions yet
        state.exp = out.session ? out.exp : who.exp * 1000;
      } catch (e) {
        error = /not allowed/.test(e?.message) ? 'this Gmail is not allowed to sync' : 'sign in: ' + (e?.message || 'unknown error');
      }
      await writeState();
    });
    render();
    await run(true);
  }

  async function keepCopy() {
    previous = JSON.stringify(data);
    await put('previous', previous);
  }

  async function call(body) {
    const res = await fetch(URL_EXEC, {method: 'POST', signal: AbortSignal.timeout?.(45000), headers: {'Content-Type': 'text/plain;charset=utf-8'},
      body: JSON.stringify(body)});
    const out = await res.json();
    if (!out.ok) throw new Error(out.error);
    return out;
  }
  async function post(body) {
    try {
      return await call({...body, ...(state.session ? {session: state.session} : {idToken: state.token})});
    } catch (e) {
      if (/login|not allowed/.test(e?.message)) { state.session = state.token = ''; state.exp = 0; await writeState(); }
      throw e;
    }
  }

  /* Not while a form is open or someone is typing: replacing items then could lose the edit. */
  const busy = () => document.querySelector('#dlg').open || document.querySelector('#dlg2').open ||
    document.querySelector('#ask').open || !!document.activeElement?.matches('input[type=text],input[type=search],textarea,select') ||
    !!document.querySelector('[data-quick] input')?.value;

  /* Before "Combine": the same thing made twice (imported on one device, restored on another)
     is kept once, under the account's id. Returns what to add to the account's copies. */
  function dedupe(cloud) {
    const live = cloud.filter(it => !it.deleted && LISTS.includes(it.collection));
    const ids = new Set(live.map(it => it.collection + '|' + it.id));
    const theirs = list => live.filter(it => it.collection === list).map(it => clean[list]({...it.data, id: it.id}));
    const low = s => s.trim().toLowerCase(), patches = [];
    /* Pairs this phone's extra items with the account's, one to one, and removes them here. */
    const match = (list, keyOf, found) => {
      const free = new Map();
      for (const t of theirs(list)) if (!data[list].some(x => x.id === t.id)) free.set(keyOf(t), [...free.get(keyOf(t)) ?? [], t]);
      data[list] = data[list].filter(x => {
        const t = !ids.has(list + '|' + x.id) && free.get(keyOf(x))?.shift();
        if (t) found?.(x, t);
        return !t;
      });
    };
    const projects = new Map();
    match('projects', p => low(p.name), (x, t) => projects.set(x.id, t.id));
    for (const x of data.tasks) if (projects.has(x.projectId)) x.projectId = projects.get(x.projectId);
    /* Tabs made on this phone are added to the account's copy of the project. */
    const tabs = new Map();
    for (const p of data.projects) {
      const t = theirs('projects').find(t => t.id === p.id);
      for (const tab of t ? p.tabs ?? [] : []) {
        const same = (t.tabs ?? []).find(v => v.id === tab.id || low(v.name) === low(tab.name));
        if (!same) patches.push(['projects', t.id, y => { (y.tabs ??= []).push(tab); }]);
        else if (same.id !== tab.id) tabs.set(tab.id, same.id);
      }
    }
    for (const x of data.tasks) if (tabs.has(x.tabId)) x.tabId = tabs.get(x.tabId);
    match('tasks', taskMark, (x, t) => {                  // never lose a tick
      for (const c of data.tasks) if (c.parentId === x.id) c.parentId = t.id;
      if (x.done && !t.done) patches.push(['tasks', t.id, y => { y.done = true; delete y.wip; if (x.doneAt) y.doneAt = x.doneAt; }]);
      else if (x.wip && !t.done && !t.wip) patches.push(['tasks', t.id, y => { y.wip = true; }]);
      const ticked = new Set(x.subtasks.filter(s => s.done).map(s => low(s.text)));
      if (t.subtasks.some(s => !s.done && ticked.has(low(s.text))))
        patches.push(['tasks', t.id, y => { for (const s of y.subtasks) if (ticked.has(low(s.text))) s.done = true; }]);
    });
    return patches;
  }

  /* First time on this browser: always download before anything is uploaded. */
  async function link(byUser) {
    if (state.paused && !byUser) return false;
    const cloud = await post({since: 0, changes: []});
    const real = cloud.items.filter(it => !it.deleted && it.collection !== 'settings');
    if (busy()) return false;
    if (!cloud.items.length) {
      if (!byUser) return false;
      const yes = LISTS.every(k => !data[k].length) || await ask('Upload to your account?', 'Your Sheet is empty for ' + state.user.email + '.\nUpload from this phone:\n' + summary(data), [['yes', 'Upload']]);
      if (!yes) return false;
      state.items = {};
      state.v = VERSION;
      diff();
    } else {
      let mode = 'download';
      if (!untouched(data)) {
        if (!byUser) return false;
        mode = await ask('This phone and your account both have data',
          'Account: ' + plural(real.length, 'item') + '\nThis phone: ' + summary(data) +
          '\n\nCombine keeps both. Where the same item is in both, the account copy is used.\nDownload uses only the account data.',
          [['combine', 'Combine'], ['download', 'Download']]);
        if (!mode) return false;
      }
      await keepCopy();
      if (mode === 'download') {
        const theme = data.theme;
        data = blank();
        data.theme = theme;
      }
      /* After a restore or undo, what was just brought back wins over an older "deleted" mark. */
      const back = state.paused && mode === 'combine' ? flatten(data) : null;
      const patches = mode === 'combine' ? dedupe(cloud.items) : [], merged = new Set();
      apply(cloud.items.filter(it => !(it.deleted && back?.has(it.collection + '|' + it.id))));
      for (const [list, id, change] of patches) {
        const x = data[list].find(x => x.id === id);
        if (x) { change(x); merged.add(list + '|' + id); }
      }
      state.items = {};
      const mine = flatten(data);
      /* an account written by an older version: send the converted form up */
      const old = cloud.items.some(it => !it.deleted && OLD_LISTS.includes(it.collection));
      for (const it of cloud.items) {
        const key = it.collection + '|' + it.id;
        state.items[key] = it.deleted ? {j: '{}', u: it.updated, d: 1} : {j: (old ? canon(it.data) : mine.get(key)) ?? JSON.stringify(it.data), u: it.updated};
      }
      state.v = old ? 0 : VERSION;
      if (mode === 'combine') {
        /* keep the account's order, with this phone's own items after it */
        for (const [key, j] of mine) {
          const was = state.items[key];
          if (!was || was.d) state.items[key] = {j, u: /^tasks\|t[ier]_/.test(key) ? 1 : Date.now(), p: 1};
          else if (key.startsWith('settings|order_') || merged.has(key)) state.items[key] = {j, u: Date.now(), p: 1};
        }
      } else diff();                                 // nothing from this phone is pending
      if (mode === 'download' && !old) for (const x of Object.values(state.items)) delete x.p;
      await save();
    }
    state.linked = state.owned = true;
    delete state.paused;
    state.since = cloud.rev;
    await writeState();
    return true;
  }

  /* Send what is waiting, then take what is new. */
  async function exchange(byUser) {
    diff();
    const deletes = Object.entries(state.items).filter(([k, x]) => x.p && x.d && !GONE.test(k)).length;
    const known = Object.keys(state.items).length;
    if (deletes > 20 && deletes > known / 3 && !state.allowDeletes) {
      if (!byUser || busy()) throw new Error(plural(deletes, 'delete') + ' waiting. Tap Sync now to confirm.');
      if (!await ask('Delete in your account too?', plural(deletes, 'item') + ' will be marked deleted in your Sheet.', [['yes', 'Delete them']]))
        throw new Error('Not sent: ' + plural(deletes, 'delete') + ' waiting');
      state.allowDeletes = true;
    }
    await writeState();
    let bad = 0;
    const skip = new Set();
    for (;;) {
      const keys = Object.keys(state.items).filter(k => state.items[k].p && !skip.has(k)).slice(0, BATCH);
      const sent = new Map(keys.map(k => [k, state.items[k]]));
      const changes = keys.map(k => {
        const [collection, id] = k.split('|'), x = state.items[k];
        return {collection, id, updated: x.u, deleted: !!x.d, data: x.d ? undefined : JSON.parse(x.j)};
      });
      const out = await post({since: state.since, changes});
      if (busy()) { again = true; return false; }     // try again later; nothing is lost
      diff();                                         // anything typed while we were waiting
      for (const a of out.applied) {
        const key = a.collection + '|' + a.id, x = state.items[key];
        if (x && sent.get(key) && x.j === sent.get(key).j && x.u === sent.get(key).u) delete x.p;
      }
      for (const r of out.rejected) { skip.add(r.collection + '|' + r.id); bad++; }
      /* Newest wins, item by item. */
      const incoming = new Map();
      for (const it of [...out.items, ...out.conflicts]) incoming.set(it.collection + '|' + it.id, it);
      const take = [];
      for (const [key, it] of incoming) {
        const x = state.items[key];
        if (x?.p && x.u > it.updated) continue;       // ours is newer and still to be sent
        take.push(it);
      }
      const before = JSON.stringify(data);
      apply(take);
      const mine = flatten(data);
      for (const it of take) {
        const key = it.collection + '|' + it.id;
        state.items[key] = it.deleted ? {j: '{}', u: it.updated, d: 1} : {j: mine.get(key) ?? JSON.stringify(it.data), u: it.updated};
      }
      diff();
      state.since = out.rev;
      if (JSON.stringify(data) !== before) await save();
      await writeState();
      if (keys.length < BATCH) break;
    }
    delete state.allowDeletes;
    if (bad) throw new Error(plural(bad, 'item') + ' too big or not accepted');
    return true;
  }

  async function run(byUser, show) {
    if (!canSave) return;
    if (show || byUser) announce = true;
    if (running) { again = true; return; }
    running = true;
    again = false;
    try {
      await locked(async () => {
        if (!await readState()) return;
        if (state.linked && diff()) await writeState();
        if (!navigator.onLine) return;
        if (!signedIn()) return;                       // changes wait; the banner asks to sign in
        paint();
        if (!state.linked && !await link(byUser)) return;
        if (await exchange(byUser)) {
          state.last = Date.now(); error = ''; await writeState();
          if (announce) {
            announce = false;
            hideAt = Date.now() + 3000;
            clearTimeout(hideTimer);
            hideTimer = setTimeout(paint, 3050);
          }
        }
      });
    } catch (e) {
      error = navigator.onLine ? (e?.message || 'unknown error') : '';
      if (state) await writeState().catch(() => {});
    } finally {
      running = false;
      if (state && !busy()) render(); else paint();
      if (again && !error) soon(busy() ? 3000 : 500);   // if someone is typing, show the new data right after
    }
  }
  /* The round Sync button. A tick appears only when the Sheet has really saved everything. */
  let tapped = false, tickUntil = 0;
  function fab() {
    const el = document.querySelector('#syncfab');
    const spin = tapped || (running && signedIn() && navigator.onLine), ok = !spin && Date.now() < tickUntil;
    el.classList.toggle('spin', spin);
    el.classList.toggle('ok', ok);
    if (el.dataset.ok !== String(ok)) { el.dataset.ok = ok; el.innerHTML = icon(ok ? 'check' : 'reset'); }
  }
  function askSignIn() {
    const dlg = document.querySelector('#dlg');
    dlg.innerHTML = '<h3>Sign in to sync</h3><p class="muted">Your changes are saved here and sync after you sign in.</p><div id="gsidlg"></div><button type="button" class="wide" data-cancel>Cancel</button>';
    dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
    dlg.showModal();
    drawButton(dlg.querySelector('#gsidlg'));
  }
  async function tap() {
    if (tapped) return;
    if (!navigator.onLine) return toast('You are offline. Changes are saved and will sync later.');
    await readState();
    if (!signedIn()) return askSignIn();
    tapped = true; tickUntil = 0; error = '';
    fab();
    try {
      while (running) await new Promise(r => setTimeout(r, 200));
      const before = state.last || 0;
      await new Promise(r => setTimeout(r, 2));
      await run(true);
      await readState();
      if (!signedIn()) askSignIn();
      else if (error) toast('Sync failed: ' + error);
      else if (state.last > before && !waiting()) { tickUntil = Date.now() + 3000; setTimeout(fab, 3050); }
      else toast('Not synced yet. Save what you are typing, then tap again.');
    } finally {
      tapped = false;
      fab();
    }
  }

  function soon(ms = 500) {
    clearTimeout(timer);
    timer = setTimeout(() => run(false), ms);
  }

  /* ---------- what the screen shows ---------- */
  function status() {
    if (!state) return ['', 'Not signed in'];
    const last = state.last ? ' · last sync ' + new Date(state.last).toLocaleString([], {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
    if (running && signedIn() && navigator.onLine) return ['', 'Syncing…' + last];
    if (error && !/login/.test(error)) return ['bad', 'Sync failed: ' + error + last];
    if (!signedIn()) return ['warn', 'Please sign in again' + (waiting() ? ' (' + waiting() + ' waiting)' : '') + last];
    if (!state.linked) return ['warn', 'Waiting to sync: tap Sync now' + last];
    if (waiting() || !navigator.onLine) return ['warn', 'Waiting to sync' + (waiting() ? ' (' + waiting() + ')' : '') + last];
    return ['ok', 'Synced' + last];
  }
  function line() {
    const [kind, text] = status();
    return `<span class="sync ${kind}">${esc(text)}</span>`;
  }
  function paint() {
    document.querySelectorAll('[data-syncline]').forEach(el => el.innerHTML = line());
    banner();
    fab();
  }
  /* "Synced" shows for 3 seconds. Problems stay until they are solved. */
  function banner() {
    const bar = document.querySelector('#syncbar'), box = document.querySelector('#syncbarin');
    let html = '';
    const say = (kind, text, act, label) => `<span class="sync ${kind}">${esc(text)}</span>${act ? btn(act, '', label) : ''}`;
    if (state && route.view !== 'settings') {
      const [kind, text] = status();
      if (running && announce && signedIn() && navigator.onLine) html = say('', 'Syncing…');
      else if (kind === 'bad') html = say(kind, text.split(' · last sync')[0], 'syncNow', 'Retry');
      else if (!signedIn()) html = say('warn', 'Please sign in again', 'openSync', 'Sign in');
      else if (!state.linked) html = say('warn', 'Waiting to sync', 'syncNow', 'Sync now');
      else if (!navigator.onLine) html = say('warn', 'Waiting to sync: you are offline');
      else if (Date.now() < hideAt) html = say('ok', 'Synced');
    }
    if (html && box.innerHTML !== html) box.innerHTML = html;   // keep the old words while it closes
    bar.classList.toggle('show', !!html);
  }
  /* Card in Settings. */
  function card() {
    const need = !signedIn();
    return `<div class="card"><b>Sync with Google Sheet</b>
      <p data-syncline role="status">${line()}</p>
      ${state ? `<p class="muted">${esc(state.user.email)}</p>` : '<p class="muted">Optional. The app works without it.</p>'}
      ${need ? '<div id="gsibtn"></div>' : btn('syncNow', 'reset', error ? 'Retry' : 'Sync now', '', 'primary wide')}
      ${state?.session && !need ? '<p class="muted">Signed in until ' + new Date(state.exp).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}) + '</p>' : ''}
      ${state ? btn('signOut', 'signout', 'Sign out', '', 'wide') : ''}
      ${state?.session && !need ? btn('signOutAll', 'signout', 'Sign out from all devices', '', 'wide danger') : ''}</div>`;
  }

  const allKeys = () => new Promise((res, rej) => {
    const rq = db.transaction(STORE).objectStore(STORE).getAllKeys();
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  /* Puts this account's data away (kept in this browser) and forgets the sign-in. */
  async function hide(always) {
    if (state.linked) diff();
    const sub = state.user.sub;
    state.session = state.token = '';
    state.exp = 0;
    if (always || state.owned || state.linked) {
      /* safety copies go with their owner, so the next user cannot find them */
      const copies = {};
      for (const key of await allKeys()) if (/^(before-tabs|before-general|damaged-)/.test(key)) copies[key] = await get(key);
      await put('stash-' + sub, {data: JSON.stringify(data), state, copies});
      for (const key of Object.keys(copies)) await removeKey(key);
      data = blank();
      previous = null;
      await removeKey('previous');
    }
    state = null;
    error = '';
    await removeKey('sync');
    await save();
  }

  async function signOut(everywhere) {
    if (navigator.onLine && signedIn()) await run(false);
    const n = waiting();
    const yes = await ask(everywhere ? 'Sign out from all devices?' : 'Sign out?', 'This account\'s data will be hidden on this phone. It comes back when the same account signs in.' +
      (everywhere ? '\n\nYour other devices must sign in again.' : '') +
      (n ? '\n\n' + plural(n, 'change') + ' not sent yet. They are kept and sent after the next sign in.' : ''), [['yes', 'Sign out']]);
    if (!yes) return;
    let failed = false;
    await locked(async () => {
      if (!await readState()) return;
      if (state.session && navigator.onLine) {
        try { await post({action: everywhere ? 'logoutAll' : 'logout'}); }
        catch (e) { failed = !/login/.test(e?.message); }
      } else failed = everywhere;
      if (everywhere && failed) return;
      await hide(false);
    });
    if (everywhere && failed) return toast('Could not reach the Sheet. You are still signed in.');
    window.google?.accounts?.id?.disableAutoSelect();
    stopSelecting();
    hideUndo();
    render();
    toast('Signed out');
  }

  /* "Delete all data": clears this device and marks every item deleted in the Sheet. */
  async function wipe(empty) {
    await readState();
    if (!state) { await replaceLocal(empty); return 'phone'; }
    if (!navigator.onLine || !signedIn()) return 'Connect to the internet and sign in first, so the Sheet is cleared too.';
    error = '';
    await run(true);                                   // take everything from the Sheet first
    await readState();
    if (error || !state?.linked || waiting()) return 'Sync did not finish. Nothing was deleted.';
    await locked(async () => {
      await readState();
      await replaceLocal(empty);
      state.allowDeletes = true;
      diff();
      await writeState();
    });
    await run(true);
    await readState();
    return error || waiting() ? 'Deleted here. The Sheet will be cleared at the next sync.' : 'both';
  }
  async function replaceLocal(empty) {
    await keepCopy();                                  // for "Undo" in Settings
    empty.lastBackup = data.lastBackup;
    data = empty;
    await save();
  }

  /* After a restore or reset, an older copy must not be pushed over the account. */
  async function replaced() {
    await locked(async () => {
      if (!await readState()) return;
      state.linked = false;
      state.paused = true;          // only a tap on Sync now may continue
      state.since = 0;
      state.items = {};
      await writeState();
    });
    if (state) setTimeout(() => toast('Sync paused. Tap Sync now in Settings.'), 100);
  }
  /* The browser's data was lost or rebuilt: forget what had been synced. */
  async function forget() {
    state = null;
    await removeKey('sync');
  }

  async function start() {
    Object.assign(actions, {
      syncTap: () => { tap(); },
      syncNow: () => { error = ''; run(true); paint(); },
      signOut: () => { signOut(false); },
      signOutAll: () => { signOut(true); },
      openSync: () => go({tab: 'more', view: 'settings'})
    });
    await readState();
    new MutationObserver(() => drawButton()).observe(document.querySelector('#main'), {childList: true});
    render();
    window.addEventListener('online', () => run(false, true));
    window.addEventListener('offline', paint);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(false, true); });
    window.addEventListener('pageshow', e => { if (e.persisted) run(false, true); });
    setInterval(() => { if (!document.hidden) run(false); }, 60000);
    run(false, true);
  }

  return {card, paint, start, forget, replaced, wipe, changed: () => { if (state) soon(); }, run};
})();
