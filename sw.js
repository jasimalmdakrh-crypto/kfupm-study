/* عمل دون إنترنت: كل ملفات التطبيق تُخزَّن عند أول فتح، ثم تُخدَم من الجهاز.
   الاستراتيجية: من التخزين أولاً (سريع ويعمل بلا شبكة) مع تحديث صامت في الخلفية،
   فيصل أي تعديل على الملفات عند الفتح التالي دون الحاجة لتغيير رقم V.
   غيّر V فقط لحذف تخزين قديم بالكامل (مثلاً بعد إعادة تسمية ملفات). بيانات المستخدم في IndexedDB لا تتأثر. */
const V = 'kfupm-v2';
const FILES = ['./', 'index.html', 'styles.css', 'core.js', 'sync.js', 'app.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

addEventListener('install', e => e.waitUntil(
  caches.open(V).then(c => Promise.all(FILES.map(f => c.add(new Request(f, { cache: 'reload' }))))).then(() => skipWaiting())
));
addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())
));
addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return; // طلبات المزامنة لا تمر من هنا
  e.respondWith((async () => {
    const cache = await caches.open(V);
    const hit = await cache.match(r, { ignoreSearch: true });
    const net = fetch(r, { cache: 'no-cache' }).then(res => { if (res && res.ok) cache.put(r, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    try { return await net; } catch (err) {
      if (r.mode === 'navigate') { const h = await cache.match('index.html'); if (h) return h; }
      return new Response('', { status: 504, statusText: 'offline' });
    }
  })());
});
