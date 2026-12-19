import { createRequire } from 'module'; import assert from 'assert';
const C = createRequire(import.meta.url)('../core.js');
const base = () => { const S = { start: '2026-12-15', tasks: [{ id: 't1', title: 'أ', date: '2026-12-15', done: false }, { id: 't2', title: 'ب', date: '2026-12-16', done: false }], hours: [], errors: [], goals: [], tomb: {}, conflicts: [] }; C.stamp(S, {}, 100); return S; };
const clone = o => JSON.parse(JSON.stringify(o));
const edit = (S, f, now) => { const sn = C.snapOf(S); f(S); C.stamp(S, sn, now); };
const ids = S => S.tasks.map(t => t.id + ':' + t.done + ':' + t.title).sort().join('|');
let n = 0; const T = async (name, f) => { await f(); n++; console.log('ok -', name); };

await T('stamp: تعديل يغيّر الختم والحذف يسجل شاهداً', () => {
  const S = base(); edit(S, s => { s.tasks[0].done = true; s.tasks.splice(1, 1); }, 200);
  assert.equal(S.tasks[0].u, 200); assert.equal(S.tomb.t2, 200);
});
await T('جهازان دون إنترنت: تعديلان على عنصرين مختلفين يبقيان', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks[0].done = true; }, 200); edit(B, s => { s.tasks[1].title = 'ب2'; }, 300);
  const R = C.merge(A, B, 400); assert.equal(ids(R), 't1:true:أ|t2:false:ب2'); assert.equal(R.conflicts.length, 0);
});
await T('تعديلان على العنصر نفسه: الأحدث يفوز والأقدم يُحفظ في التعارضات', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks[0].title = 'من A'; }, 200); edit(B, s => { s.tasks[0].title = 'من B'; }, 300);
  const R = C.merge(A, B, 400); assert.equal(R.tasks.find(t => t.id === 't1').title, 'من B');
  assert.equal(R.conflicts.length, 1); assert.equal(R.conflicts[0].item.title, 'من A');
});
await T('حذف على جهاز وتعديل أقدم على آخر: يُحذف مع تسجيل في التعارضات', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks.splice(0, 1); }, 300); edit(B, s => { s.tasks[0].done = true; }, 200);
  const R = C.merge(A, B, 400); assert.ok(!R.tasks.some(t => t.id === 't1')); assert.equal(R.conflicts.length, 1);
});
await T('تعديل بعد الحذف يعيد العنصر', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks.splice(0, 1); }, 200); edit(B, s => { s.tasks[0].done = true; }, 300);
  const R = C.merge(A, B, 400); assert.ok(R.tasks.some(t => t.id === 't1' && t.done)); assert.equal(R.tomb.t1, undefined);
});
await T('الدمج تبادلي ومتكرر دون تعارضات جديدة', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks[0].title = 'x'; s.tasks.push({ id: 't3', title: 'ج', date: '2026-12-17', done: false }); }, 200); edit(B, s => { s.tasks[0].title = 'y'; }, 300);
  const R1 = C.merge(A, B, 400), R2 = C.merge(B, A, 400); assert.equal(ids(R1), ids(R2));
  const R3 = C.merge(R1, B, 500); assert.equal(R3.conflicts.length, R1.conflicts.length); assert.equal(ids(R3), ids(R1));
});
await T('تشفير: كلمة صحيحة / خاطئة / عبث / بلا تشفير', async () => {
  const S = base(), f = await C.pack(S, 'سر123'); assert.ok(!f.includes('أ'));
  assert.deepEqual((await C.unpack(f, 'سر123')).tasks.length, 2);
  await assert.rejects(C.unpack(f, 'خطأ'), /BAD_PW/); await assert.rejects(C.unpack(f, ''), /NEED_PW/);
  const o = JSON.parse(f); o.ct = o.ct.slice(0, -4) + 'AAAA'; await assert.rejects(C.unpack(JSON.stringify(o), 'سر123'), /BAD_PW/);
  const p = await C.pack(S, ''); const q = JSON.parse(p); const pl = JSON.parse(q.payload); pl.body = pl.body.replace('أ', 'ز'); q.payload = JSON.stringify(pl);
  await assert.rejects(C.unpack(JSON.stringify(q), ''), /CORRUPT/); await assert.rejects(C.unpack('not json', ''), /INVALID/);
});

await T('تعارض يتكرر عبر مزامنات متتالية لا يتضاعف', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks[0].title = 'A'; }, 200); edit(B, s => { s.tasks[0].title = 'B'; }, 300);
  let a = C.merge(A, B, 400), b = C.merge(B, A, 401);
  for (let i = 0; i < 4; i++) { const na = C.merge(a, b, 500 + i), nb = C.merge(b, a, 500 + i); a = na; b = nb; }
  assert.equal(a.conflicts.length, 1); assert.equal(b.conflicts.length, 1); assert.equal(a.conflicts[0].id, b.conflicts[0].id);
});
await T('تعارض عولج لا يعود من جهاز آخر', () => {
  const A = base(), B = clone(A); edit(A, s => { s.tasks[0].title = 'A'; }, 200); edit(B, s => { s.tasks[0].title = 'B'; }, 300);
  const a = C.merge(A, B, 400), b = C.merge(B, A, 400); const id = a.conflicts[0].id;
  a.conflicts = []; a.cres = { [id]: 450 };
  const r = C.merge(a, b, 500); assert.equal(r.conflicts.length, 0); assert.equal(C.merge(b, a, 500).conflicts.length, 0);
});
await T('sanitize: يمنع معرّفات خبيثة وتواريخ فاسدة ويقصّ الحقول', () => {
  const d = { start: '2026-12-15', tasks: [{ id: 't1', title: 'ok', date: '2026-12-15', done: true, junk: 1 }, { id: '"><img src=x onerror=alert(1)>', title: 'x', date: '2026-12-15' }, { id: 't3', title: 'x', date: 'غدا' }, { id: 't1', title: 'dup', date: '2026-12-15' }],
    hours: [{ id: 'h1', date: '2026-12-16', m: 99999 }], errors: 'bad', goals: [{ id: 'g1', t: 5, d: 'yes' }], tomb: { 'a b': 1, t9: 5 } };
  const R = C.sanitize(d); assert.equal(R.tasks.length, 1); assert.equal(R.tasks[0].junk, undefined); assert.equal(R.dropped, 3);
  assert.equal(R.hours[0].m, 1440); assert.deepEqual(R.errors, []); assert.equal(R.goals[0].t, '5'); assert.equal(R.goals[0].d, false);
  assert.deepEqual(Object.keys(R.tomb), ['t9']); assert.throws(() => C.sanitize({ start: 'x', tasks: [] }), /INVALID/); assert.throws(() => C.sanitize(null), /INVALID/);
});
await T('unpack يعيد بيانات منظّفة (ملف يحمل عنصراً خبيثاً)', async () => {
  const S = base(); S.tasks.push({ id: 'x"y', title: 'evil', date: '2026-12-20', done: false });
  const R = await C.unpack(await C.pack(S, 'k'), 'k'); assert.equal(R.tasks.length, 2);
});
console.log(n + ' tests passed');
