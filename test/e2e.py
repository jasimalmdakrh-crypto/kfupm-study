"""اختبار شامل في متصفح حقيقي (Chromium عبر Playwright).
التشغيل:  python3 test/e2e.py      (يحتاج: pip install playwright  ثم  playwright install chromium)
يشغّل خادماً ثابتاً وخادم المزامنة محلياً، ويطبع PASS/FAIL لكل فحص."""
import os, subprocess, sys, time, tempfile, shutil, json, signal
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT, SPORT = 8765, 8799
BASE = f'http://localhost:{PORT}/'
results = []

def check(name, cond, extra=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{extra}]' if extra and not cond else ''), flush=True)

def start():
    web = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    data = tempfile.mkdtemp()
    syn = subprocess.Popen(['node', 'server/sync-server.mjs'], cwd=ROOT, env=dict(os.environ, PORT=str(SPORT), DATA_DIR=data), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.2); return web, syn, data

def errors_of(page, bucket):
    page.on('pageerror', lambda e: bucket.append('pageerror: ' + str(e)))
    page.on('console', lambda m: bucket.append('console.error: ' + m.text) if m.type == 'error' else None)

def txt(page, sel): return page.inner_text(sel).replace('\n', ' ')
def tab(page, key): page.click(f'nav button[data-i="{key}"]'); page.wait_for_timeout(150)

def main():
    web, syn, data = start(); prof = tempfile.mkdtemp()
    try:
        with sync_playwright() as p:
            # ---------- 1) الإقلاع والتخزين الدائم عبر إعادة تشغيل المتصفح ----------
            errs = []
            ctx = p.chromium.launch_persistent_context(prof, headless=True, viewport={'width': 390, 'height': 844}, locale='ar-SA', accept_downloads=True)
            pg = ctx.pages[0] if ctx.pages else ctx.new_page(); errors_of(pg, errs)
            pg.goto(BASE); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(600)
            check('الصفحة الرئيسية تظهر', 'خطة القدرات' in txt(pg, 'h1'))
            check('الخدمة (service worker) مفعّلة', pg.evaluate("navigator.serviceWorker.getRegistration().then(r=>!!(r&&r.active))"))
            pg.click('.today .ck >> nth=0') if pg.locator('.today .ck').count() else None
            # مهمة اليوم قد تكون غير موجودة إن كان التاريخ خارج الخطة؛ نختبر من الجدول
            tab(pg, 'plan'); pg.click('.ck >> nth=0'); pg.wait_for_timeout(200)
            done_before = pg.locator('.t.d').count(); check('تبديل إنجاز مهمة', done_before >= 1)
            pg.click('button[data-a="add"]'); pg.fill('#tt', 'مهمة اختبار ✓'); pg.click('#tf .btn.p'); pg.wait_for_timeout(200)
            check('إضافة مهمة', 'مهمة اختبار ✓' in pg.inner_text('#app'))
            tab(pg, 'hrs'); pg.fill('input[name=m]', '45'); pg.fill('input[name=n]', 'كمي'); pg.click('#hf .btn.p'); pg.wait_for_timeout(200)
            check('إضافة ساعات', '45 دقيقة' in pg.inner_text('#app'))
            tab(pg, 'err'); pg.fill('input[name=src]', 'نموذج 1'); pg.fill('input[name=sk]', 'كمي، نسب'); pg.click('#ef .btn.p'); pg.wait_for_timeout(200)
            check('تسجيل خطأ', 'كمي، نسب' in pg.inner_text('#app'))
            tab(pg, 'goal'); pg.fill('#gf input', 'هدف اختبار'); pg.click('#gf .btn.p'); pg.wait_for_timeout(200)
            check('إضافة هدف', 'هدف اختبار' in pg.inner_text('#app'))
            pg.wait_for_timeout(500)
            ctx.close()  # إغلاق المتصفح بالكامل
            ctx = p.chromium.launch_persistent_context(prof, headless=True, viewport={'width': 390, 'height': 844}, locale='ar-SA', accept_downloads=True)
            pg = ctx.pages[0] if ctx.pages else ctx.new_page(); errors_of(pg, errs)
            pg.goto(BASE); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(500)
            tab(pg, 'plan'); check('المهمة المضافة باقية بعد إعادة تشغيل المتصفح', 'مهمة اختبار ✓' in pg.inner_text('#app'))
            check('الإنجاز باقٍ بعد إعادة التشغيل', pg.locator('.t.d').count() >= 1)
            tab(pg, 'hrs'); check('الساعات باقية', '45 دقيقة' in pg.inner_text('#app'))
            tab(pg, 'err'); check('الأخطاء باقية', 'كمي، نسب' in pg.inner_text('#app'))
            tab(pg, 'goal'); check('الأهداف باقية', 'هدف اختبار' in pg.inner_text('#app'))

            # ---------- 2) دون إنترنت ----------
            pg.wait_for_timeout(800)
            ctx.set_offline(True)
            pg.reload(); pg.wait_for_timeout(800)
            check('إعادة التحميل دون إنترنت تعمل', 'خطة القدرات' in txt(pg, 'h1'))
            tab(pg, 'plan'); pg.click('.ck >> nth=1'); pg.wait_for_timeout(200)
            tab(pg, 'home'); tab(pg, 'bk')
            check('شاشة النسخ تعمل دون إنترنت', 'البيانات والمزامنة' in txt(pg, 'h1'))
            ctx.set_offline(False)

            # ---------- 3) نسخة احتياطية مشفّرة واستعادة ----------
            tab(pg, 'bk'); pg.fill('#pw', 'سر-قوي-123'); pg.click('button[data-a="prep"]'); pg.wait_for_selector('button[data-a="dl"]')
            with pg.expect_download() as dl: pg.click('button[data-a="dl"]')
            path = dl.value.suggested_filename; fpath = os.path.join(tempfile.mkdtemp(), path); dl.value.save_as(fpath)
            raw = open(fpath, encoding='utf-8').read()
            check('ملف النسخة مشفّر (لا نص صريح)', 'مهمة اختبار' not in raw and json.loads(raw)['enc'] is True)
            check('الامتداد .kf', path.endswith('.kf'))
            tab(pg, 'plan'); pg.locator('.t', has_text='مهمة اختبار ✓').locator('[data-a=ed]').click()
            pg.click('#md [data-a=td]'); pg.wait_for_timeout(200)
            check('حذف مهمة', 'مهمة اختبار ✓' not in pg.inner_text('#app'))
            tab(pg, 'bk'); pg.set_input_files('#fi', fpath); pg.wait_for_timeout(400)
            pg.fill('#pw', 'خطأ'); pg.click('button[data-a="vf"]'); pg.wait_for_timeout(200)
            check('كلمة سر خاطئة تُرفض', 'غير صحيحة' in pg.inner_text('#toast'))
            pg.fill('#pw', 'سر-قوي-123'); pg.click('button[data-a="vf"]'); pg.wait_for_timeout(200)
            check('التحقق من الملف السليم', 'الملف سليم' in pg.inner_text('#toast'))
            pg.click('button[data-a="rp"]'); pg.wait_for_timeout(150)
            check('الاستبدال يطلب تأكيداً', 'اضغط للتأكيد' in pg.inner_text('button[data-a="rp"]'))
            pg.click('button[data-a="rp"]'); pg.wait_for_timeout(500)
            tab(pg, 'plan'); check('الاستعادة أعادت المهمة المحذوفة', 'مهمة اختبار ✓' in pg.inner_text('#app'))
            tab(pg, 'bk'); check('نسخة تلقائية أُنشئت قبل الاستبدال', 'قبل الاستبدال' in pg.inner_text('#app'))

            # ---------- 4) إعادة الضبط (تأكيد من خطوتين) ----------
            pg.click('button[data-a="rs"]'); pg.wait_for_timeout(100)
            check('إعادة الضبط تطلب تأكيداً', 'اضغط للتأكيد' in pg.inner_text('button[data-a="rs"]'))
            tab(pg, 'home'); tab(pg, 'bk')
            check('تبديل التبويب يلغي التأكيد', 'اضغط للتأكيد' not in pg.inner_text('button[data-a="rs"]'))

            # ---------- 5) مزامنة جهازين عبر الخادم ----------
            ctxB = p.chromium.launch(headless=True).new_context(viewport={'width': 1280, 'height': 800}, locale='ar-SA')
            pb = ctxB.new_page(); errors_of(pb, errs); pb.goto(BASE); pb.wait_for_load_state('networkidle'); pb.wait_for_timeout(500)
            tab(pg, 'bk'); pg.click('details:has-text("هذا أول جهاز") summary'); pg.fill('#sy-url', f'http://localhost:{SPORT}'); pg.fill('#sy-pw', 'مزامنة-123')
            pg.click('button[data-a="synccreate"]'); pg.wait_for_timeout(1500)
            check('الجهاز الأول: المزامنة نجحت', 'آخر مزامنة ناجحة' in pg.inner_text('#app'), pg.inner_text('#toast'))
            pg.evaluate("navigator.clipboard.writeText=async t=>{window.__clip=t}")
            pg.click('button[data-a="synclink"]'); pg.wait_for_timeout(200); link = pg.evaluate('window.__clip')
            check('رمز الربط يُنسخ', link and link.startswith('kfs1.'))
            tab(pb, 'bk'); pb.click('details:has-text("جهاز إضافي") summary'); pb.fill('#sy-link', link)
            pb.click('button[data-a="synclink-in"]'); pb.wait_for_timeout(200); pb.click('button[data-a="synclink-in"]'); pb.wait_for_timeout(1800)
            check('الجهاز الثاني ارتبط', 'آخر مزامنة ناجحة' in pb.inner_text('#app'), pb.inner_text('#toast'))
            tab(pb, 'goal'); check('الجهاز الثاني استلم الهدف', 'هدف اختبار' in pb.inner_text('#app'))
            # تعديل على B ثم يصل إلى A
            tab(pb, 'goal'); pb.fill('#gf input', 'هدف من الجهاز ب'); pb.click('#gf .btn.p'); pb.wait_for_timeout(4500)
            tab(pg, 'bk'); pg.click('button[data-a="syncnow"]'); pg.wait_for_timeout(1500); tab(pg, 'goal')
            check('تعديل الجهاز ب وصل إلى أ', 'هدف من الجهاز ب' in pg.inner_text('#app'))
            # تعديل على A دون اتصال ثم يلتقي
            ctx.set_offline(True); tab(pg, 'goal'); pg.fill('#gf input', 'هدف أ دون إنترنت'); pg.click('#gf .btn.p'); pg.wait_for_timeout(3600)
            ctx.set_offline(False); tab(pg, 'bk'); pg.click('button[data-a="syncnow"]'); pg.wait_for_timeout(1500)
            tab(pb, 'bk'); pb.click('button[data-a="syncnow"]'); pb.wait_for_timeout(1500); tab(pb, 'goal')
            check('تعديل دون اتصال وصل للجهاز الآخر بعد عودة الاتصال', 'هدف أ دون إنترنت' in pb.inner_text('#app'))
            check('لا تكرار للأهداف الافتراضية بعد الدمج', pb.locator('.t', has_text='إكمال مرحلة التأسيس').count() == 1)
            ctxB.close()

            # ---------- 6) واجهة: لا تمرير أفقي، أهداف لمس، ثيم داكن ----------
            for name, vp in [('iphone', {'width': 390, 'height': 844}), ('ipad', {'width': 820, 'height': 1180}), ('desktop', {'width': 1440, 'height': 900})]:
                pg.set_viewport_size(vp); tab(pg, 'home'); pg.wait_for_timeout(200)
                ow = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
                check(f'لا تمرير أفقي ({name})', ow <= 0, str(ow))
                small = pg.evaluate("[...document.querySelectorAll('button,.btn,.ic,.ck,nav button,input,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&(r.height<36||r.width<36)&&!(e.type==='checkbox')}).length")
                check(f'أهداف اللمس كبيرة ({name})', small == 0, str(small))
                pg.screenshot(path=f'/tmp/shot_{name}_home.png', full_page=True)
            pg.set_viewport_size({'width': 390, 'height': 844}); tab(pg, 'bk'); pg.select_option('#th', 'dark'); pg.wait_for_timeout(200)
            check('الثيم الداكن يُطبَّق', pg.evaluate("document.documentElement.dataset.theme")=='dark')
            pg.screenshot(path='/tmp/shot_iphone_bk_dark.png', full_page=True); pg.select_option('#th', 'auto')
            for k in ['plan', 'err', 'hrs', 'goal']:
                tab(pg, k); pg.screenshot(path=f'/tmp/shot_iphone_{k}.png', full_page=True)
            real = [e for e in errs if 'favicon' not in e and 'Failed to load resource' not in e]
            check('لا أخطاء في وحدة التحكم', not real, '; '.join(real[:3]))
            ctx.close()
    finally:
        web.terminate(); syn.terminate(); shutil.rmtree(data, ignore_errors=True); shutil.rmtree(prof, ignore_errors=True)
    print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
main()
