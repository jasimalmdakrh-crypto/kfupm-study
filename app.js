'use strict';
/* خطة القدرات والتحصيلي — منطق الواجهة. البيانات في IndexedDB على الجهاز؛ الدمج والتشفير في core.js؛ المزامنة الاختيارية في sync.js. */
const APP_VERSION = '2.0.0';
const K = 'kfupm-plan-v1'; // مفتاح localStorage القديم (يُقرأ مرة واحدة للترحيل فقط)
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 10); };
const addD = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const today = () => iso(new Date());
const fmt = s => new Date(s + 'T12:00:00').toLocaleDateString('ar-u-ca-gregory-nu-latn', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtL = s => new Date(s + 'T12:00:00').toLocaleDateString('ar-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const ic = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const TW = 14;

const STG = w => w <= 1 ? ['تشخيص وتجهيز', 'قياس المستوى، تحديد الضعف، وإنشاء سجل الأخطاء']
  : w <= 6 ? ['تأسيس', 'بناء أساس الكمي واللفظي مع أسئلة قصيرة']
  : w <= 10 ? ['تدريب موجّه', 'رفع الدقة والسرعة والانتقال للأسئلة المختلطة']
  : w <= 12 ? ['محاكاة وتحليل', 'نماذج كاملة وتحليل الأخطاء ومعالجة الضعف']
  : ['الاختبارات المدرسية', 'المدرسة أولاً مع صيانة قدرات خفيفة'];
const TPL = w => w <= 1 ? ['اختبار تشخيصي قصير (كمي ولفظي)', 'تحديد نقاط الضعف وتثبيت الجدول', 'تجهيز سجل الأخطاء والمصادر']
  : w <= 6 ? ['درس كمي + أسئلة قصيرة', 'قدرات لفظي: تدريب قصير', 'مراجعة متباعدة للدروس السابقة', 'تسجيل الأخطاء وتحليلها', 'قراءة قصيرة ومفردات']
  : w <= 10 ? ['مجموعة كمي حسب المهارة', 'مجموعة لفظي حسب المهارة', 'تدريب مختلط مع تسجيل الزمن', 'نموذج قصير أو تدريب موجّه', 'مراجعة أخطاء الأسبوع']
  : w <= 12 ? ['نموذج قدرات كامل', 'تحليل النموذج في اليوم نفسه', 'إعادة اختبار المهارات الضعيفة', 'مراجعة سجل الأخطاء']
  : ['مراجعة المدرسة أولاً', 'صيانة قدرات اختيارية 20–30 دقيقة'];

let S, ok = true, readOnly = false, snap = {}, autos = [], la = 0, lastBk = 0, rev = 0;
let ui = { tab: 'home', week: null, edit: null, eflt: 'all', c: null, prep: null, sync: null, upd: false, off: 'pending', persisted: null, quota: '' };
let syncCfg = null, syncSt = { state: 'off', at: 0, err: '' }, syncBusy = false, syncTimer = null, lastSyncAuto = 0;

/* ---------- خطة افتراضية (معرّفات ثابتة: جهازان جديدان يدمجان دون تكرار) ---------- */
function gen(st) { const a = []; for (let w = 1; w <= TW; w++) TPL(w).forEach((t, i) => a.push({ id: 'p' + w + '-' + i, title: t, date: addD(st, 7 * (w - 1) + i), done: false, doneAt: null })); return a; }
const norm = d => Object.assign({ hours: [], errors: [], goals: [], tomb: {}, conflicts: [], cres: {} }, d);
function fresh() {
  const st = '2026-12-15';
  return norm({ start: st, tasks: gen(st), goals: ['إكمال مرحلة التأسيس', 'نموذج قدرات كامل كل أسبوع في المحاكاة', 'تنفيذ 80% من الجلسات الأساسية أسبوعياً'].map((t, i) => ({ id: 'g' + i, t, d: false })) });
}

/* ---------- التخزين الدائم (IndexedDB) ---------- */
let dbp = null;
function idb() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const q = indexedDB.open('kfupm', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => { const d = q.result; d.onversionchange = () => { d.close(); dbp = null; }; d.onclose = () => { dbp = null; }; res(d); };
    q.onerror = () => { dbp = null; rej(q.error); };
  });
  return dbp;
}
const kv = {
  async get(k) { const d = await idb(); return new Promise((r, j) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); }); },
  async set(k, v) { const d = await idb(); return new Promise((r, j) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => r(); t.onerror = () => j(t.error); t.onabort = () => j(t.error); }); }
};
async function refreshStorageInfo() {
  try {
    if (navigator.storage && navigator.storage.persisted) ui.persisted = await navigator.storage.persisted();
    if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); ui.quota = e.usage != null ? (e.usage / 1024).toFixed(0) + ' ك.ب' : ''; }
  } catch (e) { /* غير مدعوم */ }
}
async function askPersist() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignore */ } await refreshStorageInfo(); }

async function boot() {
  let loadErr = false;
  try {
    S = await kv.get('state'); autos = (await kv.get('auto')) || []; lastBk = (await kv.get('lastBackup')) || 0; syncCfg = (await kv.get('sync')) || null;
    const sa = await kv.get('syncAt'); if (sa) syncSt.at = sa;
    if (!S) { try { const r = localStorage.getItem(K); if (r) S = JSON.parse(r); } catch (e) { /* ignore */ } }
  } catch (e) { loadErr = true; }
  /* إن فشلت القراءة لا نكتب شيئاً: قد تكون بياناتك موجودة فلا نستبدلها بخطة جديدة */
  if (loadErr) { ok = false; readOnly = true; }
  let isNew = false;
  if (!S) { S = fresh(); isNew = true; } else S = norm(S);
  la = autos.length ? autos[0].at : 0;
  if (isNew) { Core.stamp(S, {}); snap = Core.snapOf(S); if (!readOnly) { try { await kv.set('state', S); } catch (e) { ok = false; } } }
  else { snap = Core.snapOf(S); Core.stamp(S, snap); }
  askPersist();
}
async function pushAuto(why) {
  const c = JSON.parse(JSON.stringify(S));
  try { autos = (await kv.get('auto')) || []; autos.unshift({ at: Date.now(), why: why || 'دورية', state: c }); autos = autos.slice(0, 10); await kv.set('auto', autos); la = Date.now(); } catch (e) { /* ignore */ }
}
function persist() {
  if (readOnly) return;
  kv.set('state', S).catch(() => { ok = false; render(); });
  if (Date.now() - la > 864e5) { la = Date.now(); pushAuto('دورية'); }
}
function save() { Core.stamp(S, snap); snap = Core.snapOf(S); rev++; persist(); scheduleSync(); }

/* ---------- حسابات ---------- */
const wk = d => Math.floor((new Date(d + 'T12:00:00') - new Date(S.start + 'T12:00:00')) / 864e5 / 7) + 1;
const curW = () => Math.min(TW, Math.max(1, wk(today())));
const pct = l => l.length ? Math.round(l.filter(t => t.done).length / l.length * 100) : 0;
const ring = p => { const c = 2 * Math.PI * 40; return `<div class="ring" role="img" aria-label="${p}%"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" class="rb"/><circle cx="50" cy="50" r="40" class="rf" stroke-dasharray="${c * p / 100} ${c}" transform="rotate(-90 50 50)"/></svg><b>${p}%</b></div>`; };
const hrs = m => (m / 60).toFixed(m % 60 ? 1 : 0);
function streak() { const ds = new Set(S.tasks.filter(t => t.doneAt).map(t => t.doneAt)); let n = 0, d = today(); if (!ds.has(d)) d = addD(d, -1); while (ds.has(d)) { n++; d = addD(d, -1); } return n; }
const L = d => new Date(d).toLocaleString('ar-u-ca-gregory-nu-latn');
const ago = t => { const d = Math.floor((Date.now() - t) / 864e5); return d <= 0 ? 'اليوم' : d === 1 ? 'أمس' : 'منذ ' + d + ' يوماً'; };

/* ---------- الشاشات ---------- */
function task(t) {
  const late = !t.done && t.date < today();
  return `<div class="t ${t.done ? 'd' : ''}"><button class="ck" data-a="tg" data-i="${esc(t.id)}" aria-label="تبديل الإنجاز" aria-pressed="${t.done}">${ic('check')}</button><div class="tx"><b>${esc(t.title)}</b><small>${fmt(t.date)}${late ? ' <span class="tag b">متأخرة</span>' : ''}</small></div><button class="ic" data-a="ed" data-i="${esc(t.id)}" aria-label="تعديل">${ic('edit')}</button></div>`;
}
function banners() {
  let h = '';
  if (ui.upd) h += `<div class="banner"><span>تم تحديث التطبيق.</span><button class="btn" data-a="reload">إعادة التحميل</button></div>`;
  if (readOnly) h += `<div class="banner bad"><span>تعذّر فتح التخزين المحلي، فلن تُحفظ تغييراتك. أغلق التطبيق وأعد فتحه، ولا تحذف بيانات المتصفح.</span></div>`;
  else if (!ok) h += `<div class="banner bad"><span>تعذّر الحفظ على هذا الجهاز. صدّر نسخة احتياطية الآن.</span><button class="btn" data-a="tab" data-i="bk">النسخ</button></div>`;
  const active = S.tasks.some(t => t.done) || S.hours.length || S.errors.length;
  if (active && (!lastBk || Date.now() - lastBk > 7 * 864e5)) h += `<div class="banner"><span>${lastBk ? 'آخر نسخة احتياطية خارج الجهاز: ' + ago(lastBk) : 'لم تحفظ نسخة احتياطية خارج الجهاز بعد.'}</span><button class="btn" data-a="tab" data-i="bk">احفظ نسخة</button></div>`;
  if (syncCfg && syncSt.state === 'err') h += `<div class="banner bad"><span>${esc(syncSt.err)}</span><button class="btn" data-a="syncnow">أعد المحاولة</button></div>`;
  return h;
}
function home() {
  const td = today(), T = S.tasks, cw = curW(), m = td.slice(0, 7);
  const tw = T.filter(t => wk(t.date) === cw), tt = T.filter(t => t.date === td), tm = T.filter(t => t.date.slice(0, 7) === m);
  const tot = S.hours.reduce((a, h) => a + h.m, 0), wm = S.hours.filter(h => wk(h.date) === cw).reduce((a, h) => a + h.m, 0);
  const up = T.filter(t => !t.done && t.date !== td).sort((a, b) => a.date < b.date ? -1 : 1).slice(0, 5);
  const s = STG(cw);
  let wb = ''; for (let w = 1; w <= TW; w++) { const p = pct(T.filter(t => wk(t.date) === w)); wb += `<div class="${w === cw ? 'cur' : ''}"><i style="height:${Math.max(p, 3)}%"></i>${w}</div>`; }
  let hb = ''; for (let i = 6; i >= 0; i--) { const d = addD(td, -i), mm = S.hours.filter(h => h.date === d).reduce((a, h) => a + h.m, 0); hb += `<div class="${i ? '' : 'cur'}"><i style="height:${Math.min(100, mm / 3)}%"></i>${new Date(d + 'T12:00:00').toLocaleDateString('ar-u-ca-gregory', { weekday: 'narrow' })}</div>`; }
  const ws = addD(S.start, 7 * (cw - 1)); let strip = '';
  for (let i = 0; i < 7; i++) {
    const d = addD(ws, i), l = T.filter(t => t.date === d), dn = l.filter(t => t.done).length;
    strip += `<div class="${l.length && dn === l.length ? 'full' : dn ? 'part' : ''} ${d === td ? 'now' : ''}"><i>${l.length ? dn + '/' + l.length : '–'}</i>${new Date(d + 'T12:00:00').toLocaleDateString('ar-u-ca-gregory', { weekday: 'short' })}</div>`;
  }
  return `<div class="top"><div><h1>خطة القدرات والتحصيلي</h1><p>جامعة الملك فهد للبترول والمعادن · بداية الخطة ${fmt(S.start)}</p></div><span class="chip">الأسبوع ${cw} من ${TW}</span></div>${banners()}
<div class="grid">
<section class="card today wide" aria-label="مهام اليوم"><div class="head"><div><h2>اليوم</h2><div class="sub">${fmtL(td)}</div></div>${ring(pct(tt))}</div>
${tt.length ? tt.map(task).join('') : '<p class="empty">لا مهام مجدولة اليوم. تابع المهام القادمة أو أضف مهمة من الجدول.</p>'}</section>
<div class="card wide"><h2>المرحلة الحالية: ${s[0]}</h2><p class="note" style="margin:0">${s[1]}</p></div>
<div class="card wide"><h2>أيام هذا الأسبوع</h2><div class="weekstrip">${strip}</div></div>
<div class="grid stats wide">
<div class="card stat">${ring(pct(T))}<div><small>الإنجاز الكلي</small><strong>${T.filter(t => t.done).length}/${T.length}</strong></div></div>
<div class="card stat">${ring(pct(tw))}<div><small>هذا الأسبوع</small><strong>${tw.filter(t => t.done).length}/${tw.length}</strong></div></div>
<div class="card stat">${ring(pct(tm))}<div><small>هذا الشهر</small><strong>${tm.filter(t => t.done).length}/${tm.length}</strong></div></div>
<div class="card stat"><div><small>أيام متتالية بإنجاز</small><strong>${streak()}</strong></div></div>
<div class="card stat"><div><small>ساعات المذاكرة</small><strong>${hrs(tot)} س</strong><small>هذا الأسبوع: ${hrs(wm)} س</small></div></div>
<div class="card stat"><div><small>سجل الأخطاء</small><strong>${S.errors.length}</strong><small>أُتقن بعد الإعادة: ${S.errors.filter(e => e.r === 'ok').length}</small></div></div></div>
<div class="card wide"><h2>المهام القادمة</h2>${up.length ? up.map(task).join('') : '<p class="note">أنجزت كل المهام. أضف مهمة جديدة من تبويب الجدول.</p>'}</div>
<div class="card"><h2>إنجاز كل أسبوع (%)</h2><div class="bars">${wb}</div></div>
<div class="card"><h2>ساعات آخر 7 أيام</h2><div class="bars">${hb}</div></div>
<div class="card wide"><h2>بعد القدرات: مرحلة التحصيلي (16 أسبوعاً)</h2><div class="tl"><span class="tag">أسبوعان تشخيص</span><span class="tag">6 أسابيع تأسيس المواد</span><span class="tag">4 أسابيع تدريب مختلط</span><span class="tag">3 أسابيع اختبارات وتحليل</span><span class="tag">أسبوع تثبيت</span></div><p class="note">تبدأ بعد الاختبارات المدرسية. الخطة تعتمد دورة قبول 2028 مبدئياً؛ تأكد من مواعيد الجامعة وقياس قبل أي تسجيل.</p></div></div>`;
}
function plan() {
  const w = ui.week || curW(), l = S.tasks.filter(t => wk(t.date) === w).sort((a, b) => a.date < b.date ? -1 : 1), s = STG(w);
  return `<div class="top"><h1>الجدول</h1><button class="btn p" data-a="add">${ic('plus')} مهمة</button></div>${banners()}
<div class="card"><div class="row sp"><button class="btn" data-a="wk" data-d="1" aria-label="الأسبوع التالي">${ic('next')}</button><div style="text-align:center"><b>الأسبوع ${w}${w === curW() ? ' (الحالي)' : ''}</b><br><span class="tag">${s[0]}</span></div><button class="btn" data-a="wk" data-d="-1" aria-label="الأسبوع السابق">${ic('prev')}</button></div>
${w !== curW() ? '<div class="row" style="justify-content:center;margin-top:6px"><button class="btn" data-a="wkcur">الأسبوع الحالي</button></div>' : ''}
<p class="note">${s[1]}. ${w >= 13 ? '' : 'في الأسبوع المزدحم: الحد الأدنى 20 دقيقة مدرسة و20 دقيقة استرجاع.'}</p>
<div class="row sp"><span>إنجاز الأسبوع</span><b>${pct(l)}%</b></div>${l.length ? l.map(task).join('') : '<p class="note">لا مهام في هذا الأسبوع. أضف مهمة جديدة.</p>'}</div>`;
}
const ET = ['مفهوم ناقص', 'قراءة', 'حساب', 'تسرع', 'وقت'];
function errs() {
  const l = S.errors.filter(e => ui.eflt === 'all' || e.r === ui.eflt);
  const o = (a, v, t) => `<option value="${v}" ${a === v ? 'selected' : ''}>${t}</option>`;
  return `<div class="top"><h1>سجل الأخطاء</h1></div>${banners()}<div class="grid"><div class="card"><h2>تسجيل خطأ</h2><form id="ef"><label>المصدر والتاريخ</label><input name="src" required placeholder="نموذج 3، 12 يناير"><label>المادة والمهارة</label><input name="sk" required placeholder="كمي، النسب"><label>نوع الخطأ</label><select name="ty">${ET.map(x => `<option>${x}</option>`).join('')}</select><label>سبب اختيار الإجابة</label><input name="rs"><label>الحل الصحيح بكلماتك</label><textarea name="sol"></textarea><label>الإجراء التالي</label><input name="nx" placeholder="3 أسئلة مشابهة بعد 48 ساعة"><br><button class="btn p" style="width:100%;margin-top:10px">حفظ الخطأ</button></form></div>
<div class="card"><div class="row sp"><h2>الأخطاء (${l.length})</h2><select data-a="ef" aria-label="تصفية" style="width:auto">${o(ui.eflt, 'all', 'الكل')}${o(ui.eflt, 'new', 'بانتظار الإعادة')}${o(ui.eflt, 'ok', 'أُتقن')}${o(ui.eflt, 'bad', 'تكرر')}</select></div>
${l.length ? l.map(e => `<div class="t" style="align-items:flex-start"><div class="tx"><b>${esc(e.sk)}</b><small>${esc(e.src)}</small><div><span class="tag b">${esc(e.ty)}</span> <span class="tag ${e.r === 'ok' ? 'o' : e.r === 'bad' ? 'b' : ''}">${e.r === 'ok' ? 'أُتقن' : e.r === 'bad' ? 'تكرر' : 'بانتظار الإعادة'}</span></div>${e.rs ? `<small>السبب: ${esc(e.rs)}</small><br>` : ''}${e.sol ? `<small>الحل: ${esc(e.sol)}</small><br>` : ''}${e.nx ? `<small>التالي: ${esc(e.nx)}</small>` : ''}
<div class="row" style="margin-top:6px"><button class="btn" data-a="er" data-i="${esc(e.id)}" data-v="ok">أصبت عند الإعادة</button><button class="btn r" data-a="er" data-i="${esc(e.id)}" data-v="bad">أخطأت مجدداً</button><button class="ic r" data-a="ed2" data-i="${esc(e.id)}" aria-label="حذف">${ic('trash')}</button></div></div></div>`).join('') : '<p class="note">لا أخطاء هنا. سجّل كل سؤال خاطئ أو بطيء لتراجعه لاحقاً.</p>'}</div></div>`;
}
function hours() {
  const l = [...S.hours].sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 30);
  return `<div class="top"><h1>ساعات المذاكرة</h1><span class="chip">${hrs(S.hours.reduce((a, h) => a + h.m, 0))} ساعة</span></div>${banners()}<div class="grid"><div class="card"><h2>إضافة وقت</h2><form id="hf"><label>التاريخ</label><input type="date" name="d" value="${today()}" required><label>المدة بالدقائق</label><input type="number" inputmode="numeric" name="m" min="5" max="960" step="5" value="60" required><label>ملاحظة</label><input name="n" placeholder="كمي، نسب"><br><button class="btn p" style="width:100%;margin-top:10px">إضافة</button></form></div>
<div class="card"><h2>آخر الجلسات</h2>${l.length ? l.map(h => `<div class="t"><div class="tx"><b>${h.m} دقيقة</b><small>${fmt(h.date)} ${esc(h.n)}</small></div><button class="ic r" data-a="hd" data-i="${esc(h.id)}" aria-label="حذف">${ic('trash')}</button></div>`).join('') : '<p class="note">لم تسجل ساعات بعد.</p>'}</div></div>`;
}
function goals() {
  return `<div class="top"><h1>الأهداف والإنجازات</h1></div>${banners()}<div class="card"><form id="gf" class="row" style="flex-wrap:nowrap"><input name="t" required placeholder="هدف جديد" aria-label="هدف جديد"><button class="btn p">إضافة</button></form>${S.goals.map(g => `<div class="t ${g.d ? 'd' : ''}"><button class="ck" data-a="gt" data-i="${esc(g.id)}" aria-label="تبديل" aria-pressed="${g.d}">${ic('check')}</button><div class="tx"><b>${esc(g.t)}</b></div><button class="ic r" data-a="gd" data-i="${esc(g.id)}" aria-label="حذف">${ic('trash')}</button></div>`).join('') || '<p class="note">أضف هدفك الأول.</p>'}</div>`;
}
const SYNC_MSG = { off: 'غير مفعّلة', busy: 'جارٍ المزامنة…', ok: 'آخر مزامنة ناجحة', offline: 'لا اتصال، ستُزامَن عند عودته', err: 'فشلت' };
function backup() {
  const cfm = (k, t, c) => ui.c === k ? 'اضغط للتأكيد' : t;
  const au = autos.map((a, i) => `<div class="t"><div class="tx"><b>${L(a.at)}</b><small>${esc(a.why)} · ${a.state.tasks.length} مهمة</small></div><button class="btn" data-a="ar" data-i="${i}">${cfm('ar' + i, 'استعادة')}</button></div>`).join('') || '<p class="note">ستُنشأ نسخة دورية تلقائياً مرة كل يوم عند التعديل.</p>';
  const cf = S.conflicts.map(c => { const it = c.item; return `<div class="t"><div class="tx"><b>${esc(it.title || it.sk || it.t || it.n || it.m || it.id)}</b><small>${esc(c.why)}</small></div><button class="btn" data-a="cr" data-i="${esc(c.id)}">استعادة</button><button class="ic" data-a="cx" data-i="${esc(c.id)}" aria-label="تجاهل">${ic('check')}</button></div>`; }).join('') || '<p class="note">لا تعارضات. عند تعارض تعديلين تُحفظ النسخة المهزومة هنا ولا تُحذف.</p>';
  const p = ui.prep, share = p && navigator.canShare && navigator.canShare({ files: [p.file] });
  const prep = p ? `<div class="banner" style="margin-top:12px;display:block"><b>${p.enc ? 'الملف المشفّر جاهز' : 'الملف غير المشفّر جاهز'}: <bdi dir="ltr">${esc(p.name)}</bdi></b><div class="row" style="margin-top:8px">${share ? `<button class="btn p" data-a="share">${ic('shield')} حفظ / مشاركة</button>` : ''}<button class="btn ${share ? '' : 'p'}" data-a="dl">تنزيل الملف</button><button class="btn" data-a="cp">نسخ كنص</button></div><p class="note" style="margin:8px 0 0">على iPhone وiPad اختر «حفظ في الملفات» من قائمة المشاركة.</p></div>` : '';
  const sy = syncCfg
    ? `<div class="kv"><span>الحالة</span><b>${SYNC_MSG[syncSt.state]}${syncSt.state === 'ok' && syncSt.at ? ' · ' + L(syncSt.at) : ''}</b></div><div class="kv"><span>الخادم</span><b class="mono">${esc(syncCfg.url)}</b></div>
       <div class="row" style="margin-top:10px"><button class="btn p" data-a="syncnow" ${syncBusy ? 'disabled' : ''}>${ic('sync')} زامن الآن</button><button class="btn" data-a="synclink">نسخ رمز الربط</button><button class="btn r" data-a="syncoff">${cfm('syncoff', 'فصل المزامنة')}</button></div>
       <p class="note">رمز الربط يحتوي كلمة السر: انقله لأجهزتك الأخرى بطريقة خاصة ولا تنشره.</p>`
    : `<p class="note">اختيارية. تحتاج خادماً صغيراً تملكه (انظر README). البيانات تُشفَّر في جهازك قبل الرفع.</p>
       <details data-d="d1" ${ui.d1 ? 'open' : ''}><summary>هذا أول جهاز: إنشاء مساحة مزامنة</summary><label>عنوان الخادم (https)</label><input id="sy-url" data-keep class="mono" placeholder="https://sync.example.com"><label>كلمة سر التشفير</label><input id="sy-pw" data-keep type="password" autocomplete="new-password"><div class="row" style="margin-top:10px"><button class="btn p" data-a="synccreate">إنشاء وبدء المزامنة</button></div></details>
       <details data-d="d2" ${ui.d2 ? 'open' : ''}><summary>جهاز إضافي: الصق رمز الربط</summary><label>رمز الربط</label><textarea id="sy-link" data-keep class="mono" placeholder="kfs1.…"></textarea><p class="note">سيُستبدل ما في هذا الجهاز ببيانات الخادم (تُحفظ نسخة قبلها).</p><div class="row"><button class="btn p" data-a="synclink-in">${cfm('synclink-in', 'ربط هذا الجهاز')}</button></div></details>`;
  return `<div class="top"><h1>البيانات والمزامنة</h1><span class="chip">v${APP_VERSION}</span></div>${banners()}<div class="grid">
<div class="card wide"><h2>حالة جهازك</h2>
<div class="kv"><span>العمل دون إنترنت</span><b>${ui.off === 'ready' ? 'جاهز ✓' : ui.off === 'none' ? 'غير متاح هنا (افتح من رابط HTTPS)' : 'قيد التجهيز…'}</b></div>
<div class="kv"><span>التخزين الدائم</span><b>${ui.persisted === true ? 'مضمون ✓' : ui.persisted === false ? 'غير مضمون' : 'غير معروف'} ${ui.quota ? '· ' + ui.quota : ''}</b></div>
<div class="kv"><span>آخر نسخة يدوية خارج الجهاز</span><b>${lastBk ? L(lastBk) : 'لم تُنشأ بعد'}</b></div>
${ui.persisted === false ? '<div class="row" style="margin-top:8px"><button class="btn" data-a="persist">اطلب تخزيناً دائماً</button></div>' : ''}</div>
<div class="card"><h2>إنشاء ملف نسخة احتياطية</h2><label for="pw">كلمة سر التشفير (موصى بها)</label><input id="pw" data-keep type="password" autocomplete="new-password"><p class="note">لا تُحفظ في أي مكان. إن نسيتها فلا يمكن فك الملف.</p><div class="row"><button class="btn p" data-a="prep">${ic('shield')} تجهيز الملف</button></div>${prep}<p id="st" class="note"></p></div>
<div class="card"><h2>استيراد</h2><input type="file" id="fi" aria-label="اختر ملف نسخة"><label for="im">أو الصق النص</label><textarea id="im" data-keep class="mono"></textarea><div class="row" style="margin-top:8px"><button class="btn" data-a="vf">تحقق فقط</button><button class="btn p" data-a="mg">دمج (مزامنة)</button><button class="btn r" data-a="rp">${cfm('rp', 'استبدال بياناتي')}</button></div></div>
<div class="card wide"><h2>المزامنة التلقائية (اختيارية)</h2>${sy}</div>
<div class="card"><h2>التعارضات (${S.conflicts.length})</h2>${cf}</div><div class="card"><h2>النسخ الدورية على الجهاز</h2>${au}<p class="note">هذه النسخ داخل الجهاز نفسه، فلا تغني عن ملف تحفظه خارجه.</p></div>
<div class="card"><h2>الإعدادات</h2><label for="th">المظهر</label><select id="th" data-a="theme"><option value="auto" ${!document.documentElement.dataset.theme ? 'selected' : ''}>حسب الجهاز</option><option value="light" ${document.documentElement.dataset.theme === 'light' ? 'selected' : ''}>فاتح</option><option value="dark" ${document.documentElement.dataset.theme === 'dark' ? 'selected' : ''}>داكن</option></select>
<label for="sd">تاريخ بداية الخطة</label><input type="date" id="sd" data-a="start" value="${esc(S.start)}"><p class="note">يغيّر ترقيم الأسابيع فقط؛ مواعيد المهام تبقى كما هي.</p></div>
<div class="card"><h2>إعادة الضبط</h2><p class="note">تُحفظ نسخة تلقائية قبل الحذف.</p><button class="btn r" data-a="rs">${cfm('rs', 'إعادة ضبط كل البيانات')}</button></div></div>`;
}
const TABS = [['home', 'home', 'الرئيسية', home], ['plan', 'cal', 'الجدول', plan], ['err', 'alert', 'الأخطاء', errs], ['hrs', 'clock', 'الساعات', hours], ['goal', 'target', 'الأهداف', goals], ['bk', 'shield', 'النسخ', backup]];

function render() {
  const y = scrollY, keep = {}; document.querySelectorAll('[data-keep]').forEach(e => { keep[e.id] = e.value; });
  $('#nav').innerHTML = TABS.map(t => `<button class="${ui.tab === t[0] ? 'on' : ''}" data-a="tab" data-i="${t[0]}" ${ui.tab === t[0] ? 'aria-current="page"' : ''}>${ic(t[1])}${t[2]}</button>`).join('');
  $('#app').innerHTML = TABS.find(t => t[0] === ui.tab)[3]();
  Object.keys(keep).forEach(id => { const e = document.getElementById(id); if (e && keep[id]) e.value = keep[id]; });
  const f = $('#fi'); if (f) f.onchange = () => { const fl = f.files[0]; if (!fl) return; const r = new FileReader(); r.onload = () => { $('#im').value = String(r.result); say('تم تحميل «' + fl.name + '». اختر: تحقق / دمج / استبدال.'); }; r.readAsText(fl); };
  scrollTo(0, y);
}
/* لا نعيد الرسم أثناء الكتابة كي لا تضيع إدخالاتك */
let pendingRender = false;
function softRender() { const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('#app').contains(a)) { pendingRender = true; return; } render(); }
document.addEventListener('focusout', () => { if (pendingRender) setTimeout(() => { const a = document.activeElement; if (!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) { pendingRender = false; render(); } }, 50); });

let toastT = null;
function toast(m) { const t = $('#toast'); t.innerHTML = `<div>${esc(m)}</div>`; clearTimeout(toastT); toastT = setTimeout(() => { t.innerHTML = ''; }, 3500); }
const say = m => { const e = $('#st'); if (e) e.textContent = m; toast(m); };

function modal(id) {
  const t = id && S.tasks.find(x => x.id === id); const d = t ? t.date : addD(S.start, 7 * ((ui.week || curW()) - 1));
  $('#md').innerHTML = `<div class="modal" data-a="bd"><div class="card" role="dialog" aria-modal="true" aria-labelledby="mt"><h2 id="mt">${t ? 'تعديل المهمة' : 'مهمة جديدة'}</h2><form id="tf"><label for="tt">العنوان</label><input id="tt" name="t" required value="${esc(t ? t.title : '')}"><label for="td">الموعد</label><input id="td" type="date" name="d" required value="${d}"><div class="row" style="margin-top:14px"><button class="btn p">حفظ</button><button type="button" class="btn" data-a="cl">إلغاء</button>${t ? '<button type="button" class="btn r" data-a="td" data-i="' + esc(id) + '">حذف</button>' : ''}</div></form></div></div>`;
  ui.edit = id || 'new'; $('#tt').focus();
}

/* ---------- المزامنة التلقائية ---------- */
const SERR = { NET: 'تعذّر الوصول للخادم.', AUTH: 'رفض الخادم رمز الربط.', BAD_PW: 'كلمة سر المزامنة لا تطابق بيانات الخادم.', CORRUPT: 'بيانات الخادم تالفة.', INVALID: 'بيانات الخادم غير صالحة.', LIMIT: 'بلغ الخادم حد المساحات.', TOO_BIG: 'البيانات أكبر من حد الخادم.', BUSY: 'الخادم مشغول، حاول لاحقاً.', NEED_PW: 'كلمة السر مطلوبة.' };
function scheduleSync() { if (!syncCfg || readOnly) return; clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(), 3000); }
async function runSync(opts) {
  if (!syncCfg || syncBusy || readOnly) return false;
  if (!navigator.onLine) { syncSt.state = 'offline'; softRender(); return false; }
  syncBusy = true; syncSt.state = 'busy'; softRender(); const rev0 = rev; let good = false;
  try {
    const r = await Sync.sync(syncCfg, S, opts);
    if (r.changedLocal) {
      if (Date.now() - lastSyncAuto > 36e5 || (opts && opts.adopt)) { lastSyncAuto = Date.now(); await pushAuto(opts && opts.adopt ? 'قبل ربط الجهاز' : 'قبل مزامنة'); }
      let n = norm(r.state);
      if (rev !== rev0 && !(opts && opts.adopt)) { n = norm(Core.merge(S, n)); syncTimer = setTimeout(() => runSync(), 1500); } // عدّلتَ أثناء المزامنة: ندمج تعديلك فوقها
      S = n; snap = Core.snapOf(S); await kv.set('state', S);
    }
    syncSt = { state: 'ok', at: Date.now(), err: '' }; try { await kv.set('syncAt', syncSt.at); } catch (e) { /* ignore */ } good = true;
  } catch (e) { syncSt = { state: 'err', at: syncSt.at, err: SERR[e.message] || 'تعذّرت المزامنة.' }; }
  syncBusy = false; softRender(); return good;
}
async function setSyncCfg(c) { syncCfg = c; if (c) await kv.set('sync', c); else { await kv.set('sync', null); syncSt = { state: 'off', at: 0, err: '' }; await kv.set('syncAt', 0); } }

/* ---------- الأحداث ---------- */
async function apply(n, why, authoritative) {
  await pushAuto(why); const old = Core.snapOf(S); S = norm(n);
  if (authoritative) Core.stamp(S, old); // يُعامَل كتعديل أحدث: ينتشر لبقية الأجهزة بدل أن يُلغى بالدمج
  snap = Core.snapOf(S); rev++; await kv.set('state', S); scheduleSync(); render();
}
const pw = () => ($('#pw') || {}).value || '';
const mkFile = async () => { const x = await Core.pack(S, pw()), name = 'kfupm-plan-' + today() + '.kf'; return { text: x, name, enc: !!pw(), file: new File([x], name, { type: 'application/octet-stream' }) }; };
const markBk = () => { lastBk = Date.now(); kv.set('lastBackup', lastBk).catch(() => {}); };

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
  const a = b.dataset.a, i = b.dataset.i;
  if (a === 'bd') { if (e.target === b) $('#md').innerHTML = ''; return; }
  if (a === 'tab') { ui.tab = i; ui.c = null; render(); scrollTo(0, 0); if (i === 'bk') refreshStorageInfo().then(() => ui.tab === 'bk' && softRender()); return; }
  if (a === 'reload') { location.reload(); return; }
  if (a === 'ed') return modal(i); if (a === 'add') return modal(); if (a === 'cl') { $('#md').innerHTML = ''; return; }
  if (a === 'wkcur') { ui.week = null; render(); return; }
  /* إجراءات تغيّر البيانات */
  let changed = true;
  if (a === 'tg') { const t = S.tasks.find(x => x.id === i); if (!t) return; t.done = !t.done; t.doneAt = t.done ? today() : null; }
  else if (a === 'td') { S.tasks = S.tasks.filter(x => x.id !== i); $('#md').innerHTML = ''; }
  else if (a === 'wk') { ui.week = Math.min(TW, Math.max(1, (ui.week || curW()) + +b.dataset.d)); changed = false; }
  else if (a === 'er') { const x = S.errors.find(y => y.id === i); if (x) x.r = b.dataset.v; }
  else if (a === 'ed2') S.errors = S.errors.filter(x => x.id !== i);
  else if (a === 'hd') S.hours = S.hours.filter(x => x.id !== i);
  else if (a === 'gt') { const g = S.goals.find(x => x.id === i); if (g) g.d = !g.d; }
  else if (a === 'gd') S.goals = S.goals.filter(x => x.id !== i);
  else if (a === 'rs') { if (ui.c !== 'rs') { ui.c = 'rs'; render(); return; } ui.c = null; pushAuto('قبل إعادة الضبط').then(() => { const keep = { tomb: S.tomb, conflicts: [], cres: S.cres }; S = Object.assign(fresh(), keep); save(); render(); toast('تمت إعادة الضبط. النسخة السابقة في «النسخ الدورية».'); }); return; }
  else changed = null;
  if (changed === null) { backupAction(a, b); return; }
  ui.c = null; if (changed) save(); render();
});
document.addEventListener('change', e => {
  const t = e.target, a = t.dataset && t.dataset.a;
  if (a === 'ef') { ui.eflt = t.value; render(); }
  else if (a === 'theme') { try { if (t.value === 'auto') localStorage.removeItem('kfupm-theme'); else localStorage.setItem('kfupm-theme', t.value); } catch (er) { /* ignore */ } if (t.value === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.value; render(); }
  else if (a === 'start' && /^\d{4}-\d{2}-\d{2}$/.test(t.value)) { S.start = t.value; save(); render(); toast('تم تغيير تاريخ البداية.'); }
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target, v = Object.fromEntries(new FormData(f));
  if (f.id === 'tf') { if (ui.edit === 'new') S.tasks.push({ id: uid(), title: v.t.trim(), date: v.d, done: false, doneAt: null }); else { const t = S.tasks.find(x => x.id === ui.edit); if (t) { t.title = v.t.trim(); t.date = v.d; } } $('#md').innerHTML = ''; }
  else if (f.id === 'ef') S.errors.unshift({ id: uid(), src: v.src.trim(), sk: v.sk.trim(), ty: v.ty, rs: v.rs.trim(), sol: v.sol.trim(), nx: v.nx.trim(), r: 'new' });
  else if (f.id === 'hf') S.hours.push({ id: uid(), date: v.d, m: +v.m, n: v.n.trim() });
  else if (f.id === 'gf') S.goals.push({ id: uid(), t: v.t.trim(), d: false });
  else return;
  save(); render();
});
/* نتذكر الأقسام المفتوحة كي لا تنطوي عند إعادة الرسم */
document.addEventListener('toggle', e => { const d = e.target.dataset && e.target.dataset.d; if (d) ui[d] = e.target.open; }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#md').innerHTML = ''; });

async function backupAction(a, b) {
  const armed = ui.c; ui.c = null; /* زر التأكيد يلزم ضغطتان متتاليتان على الزر نفسه فقط */
  const needC = k => { if (armed === k) return true; ui.c = k; render(); return false; };
  try {
    if (a === 'prep') { ui.prep = await mkFile(); render(); say(ui.prep.enc ? 'تم تجهيز ملف مشفّر.' : 'تم تجهيز ملف غير مشفّر. أضف كلمة سر لتشفيره.'); }
    else if (a === 'share') { const p = ui.prep; try { await navigator.share({ files: [p.file], title: 'نسخة خطتي' }); markBk(); render(); toast('تمت المشاركة.'); } catch (er) { if (er.name !== 'AbortError') say('تعذّرت المشاركة، استخدم «تنزيل الملف».'); } }
    else if (a === 'dl') { const p = ui.prep, l = document.createElement('a'); l.href = URL.createObjectURL(p.file); l.download = p.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 6e4); markBk(); render(); toast('بدأ التنزيل.'); }
    else if (a === 'cp') { try { await navigator.clipboard.writeText(ui.prep.text); markBk(); render(); toast('تم نسخ النص.'); } catch (_) { say('تعذّر النسخ، استخدم «تنزيل الملف».'); } }
    else if (['vf', 'mg', 'rp'].includes(a)) {
      const t = $('#im').value.trim(); if (!t) throw new Error('EMPTY'); const d = await Core.unpack(t, pw());
      if (a === 'vf') say(`الملف سليم: ${d.tasks.length} مهمة، ${d.hours.length} جلسة، ${d.errors.length} خطأ، ${d.goals.length} هدف.${d.dropped ? ' عناصر غير صالحة تم تجاهلها: ' + d.dropped : ''}`);
      else if (a === 'mg') { const n = S.conflicts.length; await apply(Core.merge(S, norm(d)), 'قبل الدمج'); say('تم الدمج. تعارضات جديدة: ' + (S.conflicts.length - n)); }
      else { if (!needC('rp')) return; await apply(d, 'قبل الاستبدال', true); say('تم الاستبدال ببيانات الملف.'); }
    }
    else if (a === 'cr') { const c = S.conflicts.find(x => x.id === b.dataset.i); if (!c) return; const arr = S[c.col], k = arr.findIndex(x => x.id === c.item.id), it = Object.assign({}, c.item); if (k < 0) arr.push(it); else arr[k] = it; delete S.tomb[it.id]; S.conflicts = S.conflicts.filter(x => x !== c); S.cres[c.id] = Date.now(); save(); render(); }
    else if (a === 'cx') { const c = S.conflicts.find(x => x.id === b.dataset.i); if (!c) return; S.conflicts = S.conflicts.filter(x => x !== c); S.cres[c.id] = Date.now(); save(); render(); }
    else if (a === 'ar') { if (!needC('ar' + b.dataset.i)) return; const l = (await kv.get('auto')) || []; const x = l[+b.dataset.i]; if (!x) return; await apply(x.state, 'قبل الاستعادة', true); toast('تمت الاستعادة.'); }
    else if (a === 'persist') { await askPersist(); render(); toast(ui.persisted ? 'التخزين مضمون الآن.' : 'لم يمنحه المتصفح. ثبّت التطبيق واستخدمه بانتظام.'); }
    else if (a === 'synccreate') {
      const cfg = Sync.cfgOk({ url: ($('#sy-url') || {}).value, token: Sync.newToken(), pw: ($('#sy-pw') || {}).value });
      if (!/^https:\/\//.test(cfg.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(cfg.url)) { say('العنوان يجب أن يبدأ بـ https://'); return; }
      await setSyncCfg(cfg); render(); const g = await runSync(); if (g) toast('بدأت المزامنة. انسخ رمز الربط لأجهزتك الأخرى.'); else { await setSyncCfg(null); render(); say('لم تنجح المزامنة الأولى: ' + (syncSt.err || 'تحقق من العنوان') + ' لم يُحفظ الربط.'); }
    }
    else if (a === 'synclink-in') {
      const cfg = Sync.parseLink(($('#sy-link') || {}).value); if (!needC('synclink-in')) return;
      await setSyncCfg(cfg); const g = await runSync({ adopt: true }); if (g) toast('تم ربط الجهاز وتحميل البيانات.'); else { await setSyncCfg(null); render(); say('فشل الربط: ' + (syncSt.err || '')); }
    }
    else if (a === 'syncnow') { const g = await runSync(); if (g) toast('تمت المزامنة.'); }
    else if (a === 'synclink') { try { await navigator.clipboard.writeText(Sync.makeLink(syncCfg)); toast('تم نسخ رمز الربط.'); } catch (_) { say('تعذّر النسخ.'); } }
    else if (a === 'syncoff') { if (!needC('syncoff')) return; await setSyncCfg(null); render(); toast('تم فصل المزامنة. بياناتك باقية في الجهاز.'); }
  } catch (er) {
    const M = { NEED_PW: 'الملف مشفّر. اكتب كلمة السر أولاً.', BAD_PW: 'كلمة السر غير صحيحة.', CORRUPT: 'فشل التحقق من السلامة: الملف تالف أو عُدّل.', EMPTY: 'اختر ملفاً أو الصق النص.', BAD_LINK: 'بيانات الربط غير صحيحة.' };
    say(M[er.message] || 'ملف غير صالح.');
  }
}

/* ---------- الإقلاع ---------- */
async function checkOffline() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') { ui.off = 'none'; return; }
  try { await navigator.serviceWorker.ready; const ks = await caches.keys(); const c = ks.length ? await (await caches.open(ks[0])).keys() : []; ui.off = c.length >= 9 ? 'ready' : 'pending'; } catch (e) { ui.off = 'none'; }
  if (ui.tab === 'bk') softRender();
}
boot().then(() => {
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { ui.upd = true; softRender(); } });
  }
  checkOffline();
  if (syncCfg) { runSync(); setInterval(() => { if (document.visibilityState === 'visible') runSync(); }, 3e5); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (S && S.start) softRender(); runSync(); } });
addEventListener('online', () => runSync());
