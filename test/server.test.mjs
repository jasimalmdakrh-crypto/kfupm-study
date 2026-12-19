import { createRequire } from 'module'; import assert from 'assert'; import fs from 'fs'; import os from 'os'; import path from 'path';
const req = createRequire(import.meta.url), C = req('../core.js'), Sy = req('../sync.js');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kfs-')); process.env.MAX_SPACES = '3';
const { createServer } = await import('../server/sync-server.mjs');
const srv = createServer(); await new Promise(r => srv.listen(0, r)); const url = 'http://127.0.0.1:' + srv.address().port;
const clone = o => JSON.parse(JSON.stringify(o));
const mk = () => { const S = { start: '2026-12-15', tasks: [{ id: 'p1-0', title: 'أ', date: '2026-12-15', done: false }, { id: 'p1-1', title: 'ب', date: '2026-12-16', done: false }], hours: [], errors: [], goals: [], tomb: {}, conflicts: [], cres: {} }; C.stamp(S, {}, 100); return S; };
const edit = (S, f, now) => { const sn = C.snapOf(S); f(S); C.stamp(S, sn, now); };
let n = 0; const T = async (name, f) => { await f(); n++; console.log('ok -', name); };
const cfg = { url, token: Sy.newToken(), pw: 'سر-المزامنة' };

await T('رابط الربط: ذهاب وإياب ورفض التالف', () => {
  const l = Sy.makeLink(cfg); assert.deepEqual(Sy.parseLink(l), cfg);
  assert.throws(() => Sy.parseLink('kfs1.!!!'), /BAD_LINK/); assert.throws(() => Sy.parseLink('x'), /BAD_LINK/); assert.throws(() => Sy.cfgOk({ url, token: 'قصير', pw: 'x' }), /BAD_LINK/);
});
await T('أول مزامنة ترفع البيانات (الخادم فارغ)', async () => {
  const A = mk(); const r = await Sy.sync(cfg, A); assert.equal(r.pushed, true);
  const raw = await (await fetch(url + '/v1/blob', { headers: { Authorization: 'Bearer ' + cfg.token } })).text(); assert.ok(!raw.includes('أ'), 'الخادم يجب ألا يرى نصاً صريحاً');
});
await T('جهازان: تعديلان مختلفان يلتقيان على الخادم', async () => {
  const A = mk(), B = clone(A); edit(A, s => { s.tasks[0].done = true; }, 200); edit(B, s => { s.tasks[1].title = 'ب2'; }, 300);
  const ra = await Sy.sync(cfg, A); const rb = await Sy.sync(cfg, B); const ra2 = await Sy.sync(cfg, ra.state);
  const k = S => S.tasks.map(t => t.id + t.done + t.title).sort().join('|');
  assert.equal(k(rb.state), k(ra2.state)); assert.equal(k(ra2.state), 'p1-0trueأ|p1-1falseب2'); assert.equal(ra2.state.conflicts.length, 0);
});
await T('مزامنة بلا تغيير لا ترفع شيئاً', async () => { const A = mk(); const r1 = await Sy.sync(cfg, A); const r2 = await Sy.sync(cfg, r1.state); assert.equal(r2.pushed, false); assert.equal(r2.changedLocal, false); });
await T('جهاز إضافي (adopt) يأخذ بيانات الخادم ولا يضاعف المهام', async () => {
  const fresh = mk(); fresh.tasks.forEach(t => { t.id = 'zz' + t.id; }); const r = await Sy.sync(cfg, fresh, { adopt: true });
  assert.equal(r.state.tasks.some(t => t.id.startsWith('zz')), false); assert.equal(r.changedLocal, true);
});
await T('تعارض كتابة متزامنة (412) يُعاد تلقائياً بلا فقد', async () => {
  const c2 = { ...cfg, token: Sy.newToken() };
  const A = mk(), B = clone(A); edit(A, s => { s.tasks[0].title = 'x'; }, 200); edit(B, s => { s.tasks[1].title = 'y'; }, 300);
  const [ra, rb] = await Promise.all([Sy.sync(c2, A), Sy.sync(c2, B)]); const f = await Sy.sync(c2, ra.state);
  assert.ok(f.state.tasks.find(t => t.id === 'p1-0').title === 'x' && f.state.tasks.find(t => t.id === 'p1-1').title === 'y');
});
await T('كلمة سر خاطئة / رمز خاطئ / خادم متوقف', async () => {
  await assert.rejects(Sy.sync({ ...cfg, pw: 'خطأ' }, mk()), /BAD_PW/);
  const other = { ...cfg, token: Sy.newToken() }; const ok = await Sy.sync(other, mk()); assert.equal(ok.pushed, true);
  await assert.rejects(Sy.sync({ ...cfg, token: 'x'.repeat(40) }, mk()).then(() => Sy.sync({ ...cfg, token: Sy.newToken() }, mk())), /LIMIT/);
  await assert.rejects(Sy.sync({ ...cfg, url: 'http://127.0.0.1:1' }, mk()), /NET/);
  const r = await fetch(url + '/v1/blob'); assert.equal(r.status, 401);
});
srv.close(); console.log(n + ' server tests passed');
