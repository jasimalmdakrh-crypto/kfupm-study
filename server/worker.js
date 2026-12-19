/* بديل لـ Cloudflare Workers + KV (ربط KV باسم SYNC). لم يُختبر في هذه البيئة: جرّبه قبل الاعتماد عليه.
   ملاحظة: KV لا يضمن الذرّية، لذا قد يخسر تعديلٌ عند مزامنة جهازين في اللحظة نفسها؛ الدمج يُصلح ذلك في المزامنة التالية. */
const H = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Expose-Headers': 'ETag', 'Cache-Control': 'no-store' };
const R = (c, b, x) => new Response(b || null, { status: c, headers: Object.assign({}, H, x) });
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return R(204);
    const u = new URL(req.url); if (u.pathname === '/health') return R(200, 'ok'); if (u.pathname !== '/v1/blob') return R(404, 'not found');
    const m = /^Bearer (\S{32,200})$/.exec(req.headers.get('Authorization') || ''); if (!m) return R(401, 'token required');
    const k = await sha(m[1]), cur = await env.SYNC.get(k, 'json');
    if (req.method === 'GET') return cur ? R(200, cur.body, { ETag: '"' + cur.version + '"', 'Content-Type': 'application/json' }) : R(404, 'empty');
    if (req.method !== 'PUT') return R(405, 'method not allowed');
    const body = await req.text(); if (body.length > 5e6) return R(413, 'too large'); try { JSON.parse(body); } catch (e) { return R(400, 'bad json'); }
    const im = req.headers.get('If-Match'), inm = req.headers.get('If-None-Match');
    if (cur ? (inm === '*' || !im || im !== '"' + cur.version + '"') : !!im) return R(412, 'version mismatch', cur ? { ETag: '"' + cur.version + '"' } : {});
    const version = (cur ? cur.version : 0) + 1; await env.SYNC.put(k, JSON.stringify({ version, body })); return R(200, 'saved', { ETag: '"' + version + '"' });
  }
};
