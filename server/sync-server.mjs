/* خادم مزامنة اختياري وصغير (بلا مكتبات). يخزّن ملفاً مشفّراً واحداً لكل رمز ربط.
   الخادم لا يستطيع قراءة بياناتك: التشفير يتم في التطبيق بكلمة سرّك.
   التشغيل:  node server/sync-server.mjs     (المتغيرات: PORT, DATA_DIR, MAX_SPACES, ORIGIN)
   مهم: لتستعمله من تطبيق مثبّت عبر HTTPS يجب أن يُقدَّم هو أيضاً عبر HTTPS (خلف Caddy أو Cloudflare Tunnel مثلاً). */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = +process.env.PORT || 8787;
const DIR = path.resolve(process.env.DATA_DIR || './sync-data');
const MAX_SPACES = +process.env.MAX_SPACES || 5;
const ORIGIN = process.env.ORIGIN || '*';
const MAX_BODY = 5 * 1024 * 1024;
fs.mkdirSync(DIR, { recursive: true });

const hits = new Map(); // حد بسيط للطلبات لكل عنوان: 120 في الدقيقة
const limited = ip => { const n = Date.now(), a = (hits.get(ip) || []).filter(t => n - t < 6e4); a.push(n); hits.set(ip, a); return a.length > 120; };
const fileOf = token => path.join(DIR, crypto.createHash('sha256').update(token).digest('hex') + '.json');
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

export function createServer() {
  return http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match, If-None-Match', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Expose-Headers': 'ETag', 'Cache-Control': 'no-store' };
    const send = (code, body, extra) => { res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, cors, extra)); res.end(body || ''); };
    if (req.method === 'OPTIONS') return send(204);
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return send(200, 'ok');
    if (url.pathname !== '/v1/blob') return send(404, 'not found');
    if (limited(req.socket.remoteAddress)) return send(429, 'too many requests');
    const m = /^Bearer (\S{32,200})$/.exec(req.headers.authorization || '');
    if (!m) return send(401, 'token required');
    const f = fileOf(m[1]), cur = read(f);
    if (req.method === 'GET') return cur ? send(200, cur.body, { 'ETag': '"' + cur.version + '"', 'Content-Type': 'application/json; charset=utf-8' }) : send(404, 'empty');
    if (req.method !== 'PUT') return send(405, 'method not allowed');
    const chunks = []; let size = 0, dead = false;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { dead = true; send(413, 'too large'); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (dead) return;
      const body = Buffer.concat(chunks).toString('utf8');
      try { JSON.parse(body); } catch (e) { return send(400, 'bad json'); }
      const im = req.headers['if-match'], inm = req.headers['if-none-match'];
      if (cur) { if (inm === '*' || (im && im !== '"' + cur.version + '"') || !im) return send(412, 'version mismatch', { 'ETag': '"' + cur.version + '"' }); }
      else {
        if (im) return send(412, 'version mismatch');
        if (fs.readdirSync(DIR).filter(x => x.endsWith('.json')).length >= MAX_SPACES) return send(403, 'space limit reached');
      }
      const version = (cur ? cur.version : 0) + 1, tmp = f + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version, at: Date.now(), body })); fs.renameSync(tmp, f);
      send(200, 'saved', { 'ETag': '"' + version + '"' });
    });
  });
}
if (import.meta.url === 'file://' + process.argv[1]) createServer().listen(PORT, () => console.log('sync server on :' + PORT + ' data=' + DIR));
