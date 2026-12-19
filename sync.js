/* عميل المزامنة الاختياري: يحمّل الملف المشفّر من الخادم، يدمجه مع بياناتك بلا فقد، ثم يرفع النتيجة.
   كل التشفير يتم هنا في الجهاز؛ الخادم يرى نصاً مشفراً فقط. يعمل في المتصفح وفي Node للاختبار. */
(function (g) {
  const Core = g.Core || (typeof require !== 'undefined' ? require('./core.js') : null);
  const same = (a, b) => JSON.stringify([Core.snapOf(a), a.tomb || {}, a.startU || 0, a.start, (a.conflicts || []).map(c => c.id).sort(), Object.keys(a.cres || {}).sort()]) ===
                         JSON.stringify([Core.snapOf(b), b.tomb || {}, b.startU || 0, b.start, (b.conflicts || []).map(c => c.id).sort(), Object.keys(b.cres || {}).sort()]);
  const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  const newToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
  const makeLink = c => 'kfs1.' + b64u(JSON.stringify({ u: c.url, t: c.token, p: c.pw }));
  function parseLink(s) {
    const m = /^kfs1\.([A-Za-z0-9_-]+)$/.exec(String(s || '').trim()); if (!m) throw new Error('BAD_LINK');
    let o; try { o = JSON.parse(unb64u(m[1])); } catch (e) { throw new Error('BAD_LINK'); }
    const cfg = cfgOk({ url: o.u, token: o.t, pw: o.p }); return cfg;
  }
  function cfgOk(c) {
    const url = String(c.url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/.test(url) || String(c.token || '').length < 32 || !c.pw) throw new Error('BAD_LINK');
    return { url, token: String(c.token), pw: String(c.pw) };
  }
  async function call(cfg, method, headers, body) {
    let r; try { r = await fetch(cfg.url + '/v1/blob', { method, headers: Object.assign({ Authorization: 'Bearer ' + cfg.token }, headers), body, cache: 'no-store' }); } catch (e) { throw new Error('NET'); }
    return r;
  }
  /* يعيد { state, changedLocal, pushed } أو يرمي NET / AUTH / CORRUPT / BAD_PW ... */
  async function sync(cfg, local, opts) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await call(cfg, 'GET');
      if (r.status === 401) throw new Error('AUTH');
      if (r.status !== 404 && r.status !== 200) throw new Error('SERVER_' + r.status);
      let merged = local, etag = null, remote = null;
      if (r.status === 200) {
        etag = r.headers.get('ETag'); remote = await Core.unpack(await r.text(), cfg.pw);
        if (opts && opts.adopt) return { state: remote, changedLocal: true, pushed: false }; // جهاز إضافي: خذ بيانات الخادم كما هي
        merged = Core.merge(local, remote);
      }
      const needPush = !remote || !same(merged, remote);
      if (!needPush) return { state: merged, changedLocal: !same(merged, local), pushed: false };
      const p = await call(cfg, 'PUT', Object.assign({ 'Content-Type': 'application/json' }, etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }), await Core.pack(merged, cfg.pw));
      if (p.status === 200) return { state: merged, changedLocal: !same(merged, local), pushed: true };
      if (p.status === 412) { local = merged; continue; }
      if (p.status === 401) throw new Error('AUTH'); if (p.status === 403) throw new Error('LIMIT'); if (p.status === 413) throw new Error('TOO_BIG');
      throw new Error('SERVER_' + p.status);
    }
    throw new Error('BUSY');
  }
  const Sync = { sync, makeLink, parseLink, cfgOk, newToken, same };
  if (typeof module !== 'undefined') module.exports = Sync; else g.Sync = Sync;
})(typeof globalThis !== 'undefined' ? globalThis : this);
