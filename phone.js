// Study30 on the iPhone. The panel (panel.html) normally talks to the helper on the Mac; here this file stands in
// for it (window.PHONE_IO): progress is kept on the phone and synced through your private GitHub repo, links open
// in Safari, and your notes travel with the progress to the Mac, which adds them to its LOG.md files.
// The merge rules are the same as in sync.py; tests/merge_cases.json keeps the two in step.
(function () {
  'use strict';
  const API = (typeof window !== 'undefined' && window.STUDY30_API) || 'https://api.github.com', FILE = 'progress.json';   // STUDY30_API: tests only
  const K_STATE = 'study30.state', K_CFG = 'study30.sync', K_LOGS = 'study30.logs';
  const LOCAL = ['run', 'notes'], KEEP_LOGS_MS = 45 * 864e5;

  // ---------- merging (same rules as sync.py) ----------
  const num = x => typeof x === 'number' && isFinite(x) ? x : 0;
  const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {};
  const strip = t => { const o = {}; for (const k in t) if (LOCAL.indexOf(k) < 0) o[k] = t[k]; return o; };
  function mergeTrack(a, b, ids) {
    if (!a || typeof a !== 'object') return b && typeof b === 'object' ? Object.assign({}, b) : {};
    if (!b || typeof b !== 'object') return strip(a);
    const [nw, old] = num(a.updated) >= num(b.updated) ? [a, b] : [b, a];
    const t = strip(nw);
    const done = Object.assign({}, obj(old.done), obj(nw.done));
    const days = Object.assign({}, obj(old.days));
    for (const [d, x] of Object.entries(obj(nw.days))) {
      const y = days[d];
      if (x && typeof x === 'object' && y && typeof y === 'object') {
        const xi = (x.ids || []).slice();
        days[d] = {m: Math.max(num(x.m), num(y.m)), ids: xi.concat((y.ids || []).filter(i => xi.indexOf(i) < 0))};
      } else days[d] = x;
    }
    t.done = done; t.days = days; t.bm = Object.assign({}, obj(old.bm), obj(nw.bm));
    t.updated = Math.max(num(a.updated), num(b.updated));
    let pos = t.pos;
    if (ids && ids.length && Number.isInteger(pos)) {
      // The lesson you're on was finished on the other device: move past it (a lesson you chose to redo stays).
      if (pos >= 0 && pos < ids.length && done[ids[pos]] && !obj(nw.done)[ids[pos]]) {
        while (pos < ids.length && done[ids[pos]]) pos++;
        t.pos = pos;
      }
      t.end = pos >= ids.length;
    }
    return t;
  }
  function mergeLogs(a, b, now) {
    now = now == null ? Date.now() : now;
    const out = {};
    for (const e of (a || []).concat(b || []))
      if (e && typeof e.id === 'string' && now - num(e.at) < KEEP_LOGS_MS && !out[e.id]) out[e.id] = e;
    return Object.values(out).sort((x, y) => num(x.at) - num(y.at) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  }
  function mergeDocs(a, b, ids, now) {
    a = obj(a); b = obj(b); ids = obj(ids);
    const ta = obj(a.tracks), tb = obj(b.tracks), tracks = {};
    for (const k of Array.from(new Set(Object.keys(ta).concat(Object.keys(tb)))).sort()) tracks[k] = mergeTrack(ta[k], tb[k], ids[k]);
    return {v: 2, tracks, logs: mergeLogs(a.logs, b.logs, now)};
  }
  function docOf(state) {
    const tracks = {};
    for (const [k, t] of Object.entries(obj(obj(state).tracks))) if (t && typeof t === 'object') tracks[k] = strip(t);
    return {v: 2, tracks, logs: (obj(state).logs || []).slice()};
  }
  function withLocal(doc, state) {
    const mine = obj(obj(state).tracks), tracks = {};
    for (const [k, t0] of Object.entries(obj(doc.tracks))) {
      const t = Object.assign({}, t0);
      for (const f of LOCAL) if (f in obj(mine[k])) t[f] = mine[k][f];
      tracks[k] = t;
    }
    const out = {v: 2, tracks};
    if ('track' in obj(state)) out.track = state.track;
    return out;
  }
  const mergeStates = (incoming, stored, ids) => withLocal(mergeDocs(docOf(incoming), docOf(stored), ids), incoming);
  function canon(x) {
    if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
    if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
    return JSON.stringify(x);
  }
  const sorted = x => Array.isArray(x) ? x.map(sorted)
    : x && typeof x === 'object' ? Object.keys(x).sort().reduce((o, k) => (o[k] = sorted(x[k]), o), {}) : x;
  const merge = {mergeTrack, mergeLogs, mergeDocs, docOf, withLocal, mergeStates, canon};
  if (typeof module !== 'undefined' && module.exports) { module.exports = merge; return; }   // Node tests

  // ---------- storage ----------
  const load = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const keep = (k, v) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  const cfg = () => obj(load(K_CFG));
  const ids = () => { const o = {}; for (const [k, p] of Object.entries(window.PLANS || {})) o[k] = p.lessons.map(l => l.id); return o; };

  // ---------- GitHub ----------
  const b64enc = s => { const b = new TextEncoder().encode(s); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(x); };
  const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\s/g, '')), c => c.charCodeAt(0)));
  async function gh(c, method, path, body) {
    let r;
    try {
      r = await fetch(API + path, {method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
        headers: {Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}});
    } catch (e) { throw new Error('Offline. It syncs when you are back online.'); }
    let data = null; try { data = await r.json(); } catch (e) {}
    return {status: r.status, data};
  }
  function explain(status, repo) {
    if (status === 401) return 'GitHub refused the key. Get a new setup code from your Mac.';
    if (status === 403) return `The key can't write to ${repo}.`;
    if (status === 404) return `Can't find ${repo}, or the key has no access to it.`;
    return `GitHub answered ${status}. It tries again soon.`;
  }
  async function getFile(c) {
    const {status, data} = await gh(c, 'GET', `/repos/${c.repo}/contents/${FILE}`);
    if (status === 404) return {doc: null, sha: null};
    if (status !== 200 || !data) throw new Error(explain(status, c.repo));
    return {doc: JSON.parse(b64dec(data.content)), sha: data.sha};
  }
  async function putFile(c, doc, sha) {
    const body = {message: 'Sync from the iPhone', content: b64enc(JSON.stringify(sorted(doc), null, 1))};
    if (sha) body.sha = sha;
    const {status, data} = await gh(c, 'PUT', `/repos/${c.repo}/contents/${FILE}`, body);
    if (status === 409 || status === 422) return false;      // changed meanwhile: read, merge, try again
    if (status !== 200 && status !== 201) throw new Error(explain(status, c.repo));
    return !!(data && data.content);
  }

  // ---------- syncing ----------
  let running = null, timer = null, listeners = [];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  function sync() {
    if (!cfg().token) return Promise.resolve(false);
    if (!running) running = doSync().finally(() => { running = null; });
    return running;
  }
  async function doSync() {
    const c = cfg();
    let ok = false;
    try {
      for (let i = 0; i < 4 && !ok; i++) {
        if (i) await wait(1000 * i);
        const {doc: remote, sha} = await getFile(c);
        const local = load(K_STATE) || {}, queue = load(K_LOGS) || [];
        const mine = docOf(local); mine.logs = mergeLogs(mine.logs, queue);
        const doc = mergeDocs(mine, remote, ids());
        keep(K_STATE, withLocal(doc, load(K_STATE) || local));
        ok = (remote && canon(doc) === canon(remote)) || await putFile(c, doc, sha);
        if (ok) {                                   // the notes are in the synced file now: forget the copies here
          const sent = new Set(doc.logs.map(e => e.id));
          keep(K_LOGS, (load(K_LOGS) || []).filter(e => !sent.has(e.id)));
        }
      }
      if (!ok) throw new Error('Your Mac kept changing it. It tries again soon.');
      Object.assign(c, {last: Date.now(), error: '', synced: true});
    } catch (e) { c.error = e.message || String(e); }
    const now = cfg();                              // keep the key if it changed meanwhile
    keep(K_CFG, Object.assign(now, {last: c.last || now.last || 0, error: c.error, synced: !!(c.synced || now.synced)}));
    listeners.forEach(f => f());
    return ok;
  }
  const soon = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };

  // ---------- what the panel calls ----------
  function post(path, body) {
    if (path === '/api/state') {
      let incoming; try { incoming = JSON.parse(body); } catch (e) { return Promise.resolve(); }
      keep(K_STATE, mergeStates(incoming, load(K_STATE), ids()));   // keeps progress synced in meanwhile
      soon(8000);
    } else if (path.indexOf('/api/log') === 0) {
      const track = new URLSearchParams(path.split('?')[1] || '').get('track') || 'ai';
      const text = String(body).replace(/^(\n## [^\n]*)/, '$1 · 📱 iPhone');
      const q = load(K_LOGS) || [];
      q.push({id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), track, text, at: Date.now()});
      keep(K_LOGS, q);
      soon(1500);
    }
    return Promise.resolve();
  }
  function cmd(o) {
    switch (o.cmd) {
      case 'open': window.open(o.url, '_blank'); return Promise.resolve({ok: true});
      case 'attention': chime(); return Promise.resolve({ok: true});
      case 'urls': return Promise.resolve({});
      case 'app': return Promise.resolve({ok: false});   // Anki → AnkiWeb; Voice Memos: open it yourself
      default: return Promise.resolve({ok: true});        // window layout and closing: nothing to do on a phone
    }
  }
  const raw = () => localStorage.getItem(K_STATE) || '';
  const ENV = {phone: true, logPaths: {}};
  async function loadAll() {
    if (!cfg().synced) await setup();
    await Promise.race([sync(), wait(6000)]);
    return [raw(), ENV];
  }
  const refresh = () => sync().then(raw, raw);
  function syncLabel() {
    const c = cfg();
    if (c.error) return '⚠️ ' + c.error;
    if (!c.last) return 'Not synced yet';
    const m = Math.round((Date.now() - c.last) / 60000);
    return '🔄 Synced ' + (m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago');
  }
  const syncNow = () => sync().then(() => window.render && window.render());
  function reconnect() { if (confirm('Connect again with a new setup code from your Mac?')) { keep(K_CFG, {}); location.reload(); } }

  // ---------- first run: paste the setup code from the Mac ----------
  function setup() {
    return new Promise(resolve => {
      const app = document.getElementById('app');
      const draw = (msg, busy) => {
        app.innerHTML = `<div class="center"><div class="big">📱</div><h1>Connect Study30</h1>
          <p class="mut">Your progress comes from your Mac. On the Mac, open Study30 → <b>📱 iPhone</b> → <b>Copy iPhone setup code</b>.
          It lands on this iPhone's clipboard.</p></div>
          <button class="start" id="paste" ${busy ? 'disabled' : ''}>${busy ? 'Connecting…' : '📋 Paste setup code'}</button>
          <textarea id="code" placeholder="…or paste it here: study30:yourname/study30-sync:github_pat_…"></textarea>
          <button class="start alt" id="go" ${busy ? 'disabled' : ''}>Connect</button>
          ${msg ? `<div class="tip warn">${msg.replace(/[<&]/g, '')}</div>` : ''}`;
        document.getElementById('paste').onclick = async () => {
          try { document.getElementById('code').value = await navigator.clipboard.readText(); } catch (e) {}
          connect();
        };
        document.getElementById('go').onclick = connect;
      };
      async function connect() {
        const m = /^\s*study30:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+):(\S+)\s*$/.exec(document.getElementById('code').value || '');
        if (!m) return draw("That isn't a setup code. Copy it again on your Mac.");
        draw('', true);
        const c = {repo: m[1], token: m[2]};
        try {
          const {status, data} = await gh(c, 'GET', `/repos/${c.repo}`);
          if (status !== 200) return draw(explain(status, c.repo));
          if (!data || !data.private) return draw(`${c.repo} is public. Your progress needs a private repo.`);
        } catch (e) { return draw(e.message); }
        keep(K_CFG, c);
        if (!(await sync())) return draw(cfg().error || "Couldn't sync. Try again.");
        resolve();
      }
      draw('');
    });
  }

  // ---------- sound: a soft two-note chime (iOS lets a page play sound only after a tap) ----------
  let ac = null;
  function unlock() {
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) {}
  }
  document.addEventListener('touchend', unlock, {passive: true});
  document.addEventListener('click', unlock);
  function chime() {
    if (!ac || document.visibilityState !== 'visible') return;
    const t = ac.currentTime;
    [880, 1318.5].forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain(), s = t + i * 0.14;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.3, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.7);
      o.connect(g); g.connect(ac.destination); o.start(s); o.stop(s + 0.75);
    });
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });
  document.documentElement.classList.add('phone');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.PHONE_IO = {post, cmd, load: loadAll, refresh, raw, syncLabel, syncNow, reconnect, onSync: f => listeners.push(f)};
})();
