/* منطق الدمج والتشفير: يعمل في المتصفح وفي Node للاختبار */
(function (g) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const COLS = ['tasks', 'hours', 'errors', 'goals'];
  const b64 = u => { let s = ''; const a = new Uint8Array(u); for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  async function key(pw, salt) {
    const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function pack(obj, pw) {
    const body = JSON.stringify(obj), payload = JSON.stringify({ sum: await sha(body), body });
    if (!pw) return JSON.stringify({ v: 1, enc: false, payload });
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(pw, salt), enc.encode(payload));
    return JSON.stringify({ v: 1, enc: true, salt: b64(salt), iv: b64(iv), ct: b64(ct) });
  }
  async function unpack(text, pw) {
    let f; try { f = JSON.parse(text); } catch (e) { throw new Error('INVALID'); }
    let payload = f.payload;
    if (f.enc) {
      if (!pw) throw new Error('NEED_PW');
      try { payload = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await key(pw, unb64(f.salt)), unb64(f.ct))); }
      catch (e) { throw new Error('BAD_PW'); }
    }
    let p; try { p = JSON.parse(payload); } catch (e) { throw new Error('INVALID'); }
    if (!p || typeof p.body !== 'string' || await sha(p.body) !== p.sum) throw new Error('CORRUPT');
    let d; try { d = JSON.parse(p.body); } catch (e) { throw new Error('INVALID'); }
    return sanitize(d);
  }

  /* تنظيف البيانات الواردة (ملف/خادم): يُسقط ما ليس بصيغة سليمة ويمنع حقن HTML عبر المعرّفات */
  const ID = /^[A-Za-z0-9_-]{1,64}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
  const str = (v, n) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, n || 2000);
  const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
  const stampsOf = (o, r) => { if (num(o.u)) r.u = num(o.u); if (num(o.p)) r.p = num(o.p); return r; };
  const SHAPE = {
    tasks: o => DATE.test(o.date) ? stampsOf(o, { id: o.id, title: str(o.title, 300), date: o.date, done: o.done === true, doneAt: DATE.test(o.doneAt) ? o.doneAt : null }) : null,
    hours: o => DATE.test(o.date) ? stampsOf(o, { id: o.id, date: o.date, m: Math.min(1440, Math.max(0, Math.round(num(o.m)))), n: str(o.n, 300) }) : null,
    errors: o => stampsOf(o, { id: o.id, src: str(o.src, 300), sk: str(o.sk, 300), ty: str(o.ty, 60), rs: str(o.rs, 600), sol: str(o.sol, 3000), nx: str(o.nx, 600), r: o.r === 'ok' || o.r === 'bad' ? o.r : 'new' }),
    goals: o => stampsOf(o, { id: o.id, t: str(o.t, 300), d: o.d === true })
  };
  function sanitizeItem(col, o) { return o && typeof o === 'object' && typeof o.id === 'string' && ID.test(o.id) ? SHAPE[col](o) : null; }
  function sanitize(d) {
    if (!d || typeof d !== 'object' || !DATE.test(d.start) || !Array.isArray(d.tasks)) throw new Error('INVALID');
    const R = { start: d.start, startU: num(d.startU), tomb: {}, conflicts: [] }; let dropped = 0;
    COLS.forEach(c => { R[c] = []; const seen = new Set(); (Array.isArray(d[c]) ? d[c] : []).forEach(o => { const i = sanitizeItem(c, o); if (i && !seen.has(i.id)) { seen.add(i.id); R[c].push(i); } else dropped++; }); });
    if (d.tomb && typeof d.tomb === 'object') Object.keys(d.tomb).forEach(k => { if (ID.test(k) && num(d.tomb[k])) R.tomb[k] = num(d.tomb[k]); });
    (Array.isArray(d.conflicts) ? d.conflicts : []).slice(-200).forEach(c => {
      if (c && ID.test(String(c.id)) && COLS.indexOf(c.col) >= 0) { const it = sanitizeItem(c.col, c.item); if (it) R.conflicts.push({ id: c.id, col: c.col, item: it, why: str(c.why, 120), at: num(c.at) }); }
    });
    R.cres = {}; if (d.cres && typeof d.cres === 'object') Object.keys(d.cres).slice(-1000).forEach(k => { if (ID.test(k) && num(d.cres[k])) R.cres[k] = num(d.cres[k]); });
    Object.defineProperty(R, 'dropped', { value: dropped, enumerable: false });
    return R;
  }
  const OLD = 'نسخة أقدم من تعديل متعارض', DEL = 'حُذف على جهاز آخر';
  /* قيم فارغة/false/null تُعامل كغياب الحقل، فلا يظهر تعارض وهمي بين عنصر خام وآخر منظَّف */
  const strip = o => { const r = {}; Object.keys(o).sort().forEach(k => { const v = o[k]; if (k !== 'u' && k !== 'p' && v !== null && v !== undefined && v !== '' && v !== false) r[k] = v; }); return JSON.stringify(r); };
  function snapOf(S) {
    const m = {}; COLS.forEach(c => (S[c] || []).forEach(i => { m[i.id] = strip(i); }));
    m.__start = JSON.stringify([S.start]); return m;
  }
  /* يختم كل عنصر تغيّر بوقت التعديل، ويسجل المحذوفات كشواهد حذف */
  function stamp(S, snap, now) {
    now = now || Date.now(); S.tomb = S.tomb || {}; const seen = new Set();
    COLS.forEach(c => (S[c] || []).forEach(i => { seen.add(i.id); if (snap[i.id] !== strip(i) || !i.u) { if (i.u) i.p = i.u; i.u = now; } delete S.tomb[i.id]; }));
    Object.keys(snap).forEach(id => { if (id !== '__start' && !seen.has(id)) S.tomb[id] = now; });
    if (!S.startU || (snap.__start !== undefined && snap.__start !== JSON.stringify([S.start]))) S.startU = now;
    return S;
  }
  /* دمج بلا فقد صامت: الأحدث يفوز، والنسخة المهزومة تُحفظ في سجل التعارضات */
  function merge(A, B, now) {
    now = now || Date.now();
    const R = Object.assign({}, A); R.tomb = {};
    const tA = A.tomb || {}, tB = B.tomb || {};
    new Set(Object.keys(tA).concat(Object.keys(tB))).forEach(id => { R.tomb[id] = Math.max(tA[id] || 0, tB[id] || 0); });
    const cres = Object.assign({}, A.cres || {}, B.cres || {}); // تعارضات عالجها المستخدم: لا تعود من جهاز آخر
    const cf = [], seenC = new Set();
    (A.conflicts || []).concat(B.conflicts || []).forEach(c => { if (!seenC.has(c.id) && !cres[c.id]) { seenC.add(c.id); cf.push(c); } });
    const log = (col, item, why) => {
      const id = 'c_' + col + '_' + item.id + '_' + (item.u || 0) + '_' + (why === DEL ? 'd' : 'o');
      if (!seenC.has(id) && !cres[id]) { seenC.add(id); cf.push({ id, col, item, why, at: now }); }
    };
    COLS.forEach(col => {
      const m = new Map(); (A[col] || []).forEach(i => m.set(i.id, i));
      (B[col] || []).forEach(b => {
        const a = m.get(b.id); if (!a) { m.set(b.id, b); return; }
        if (strip(a) === strip(b)) { if ((b.u || 0) > (a.u || 0)) m.set(b.id, b); return; }
        const bw = (b.u || 0) > (a.u || 0) || ((b.u || 0) === (a.u || 0) && strip(b) > strip(a));
        const w = bw ? b : a, l = bw ? a : b;
        if (w.p !== l.u) log(col, l, OLD); // لا تعارض إن كان الفائز مبنياً على الخاسر
        m.set(b.id, w);
      });
      const out = [];
      m.forEach((it, id) => { const t = R.tomb[id]; if (t && t >= (it.u || 0)) { log(col, it, DEL); return; } if (t) delete R.tomb[id]; out.push(it); });
      R[col] = out;
    });
    if ((B.startU || 0) > (A.startU || 0)) { R.start = B.start; R.startU = B.startU; }
    R.conflicts = cf.slice(-200); R.cres = cres; return R;
  }
  const Core = { pack, unpack, stamp, snapOf, merge, sanitize, COLS };
  if (typeof module !== 'undefined') module.exports = Core; else g.Core = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
