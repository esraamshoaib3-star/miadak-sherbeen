/* Service Worker — يخلي التطبيق يفتح من غير نت ويحدّث نفسه
   كل حاجة التطبيق محتاجها بقت جوه الموقع نفسه (الاستايل جوه الصفحة، أيقونات وخط محليين)،
   فمفيش أي طلب لمكتبة خارجية وقت الفتح.
   لما ترفعي نسخة جديدة، غيّري الرقم في CACHE_NAME (v3 → v4)
   عشان الأجهزة تسيب النسخة القديمة. */
const CACHE_NAME = 'miadak-sherbeen-v4';

// ملفات التطبيق نفسها — كلها محلية وبتتخزن مع التثبيت
const SHELL = [
  './',
  './index.html',
  './app.js',
  './cairo.woff2',
  './config.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './icon-32.png',
  './favicon.ico'
];

/* ملاحظة: supabase.min.js مش في القايمة فوق عن قصد.
   هو مش بيتحمّل أصلاً غير لما config.js يكون فيه رابط ومفتاح حقيقيين،
   فمش منطقي ننزّله لكل حد بيستخدم الوضع التجريبي. أول ما يتحمّل مرة
   بيتخزن هنا برضه، وبعدها بيفتح أوفلاين زي أي ملف تاني. */

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // كل ملف لوحده، عشان لو واحد ناقص ما يفشلش التثبيت كله
      Promise.all(SHELL.map((url) => cache.add(url).catch(() => null)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // قاعدة البيانات والـ API: نت بس، مفيش كاش (عشان البيانات ما تبقاش قديمة)
  if (!sameOrigin) return;

  // ملف الإعدادات: نجيب الجديد دايماً (عشان لو غيّرتي المفتاح يشتغل فوراً)
  if (url.pathname.endsWith('/config.js')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // صفحات: نجيب الجديد، ولو النت فصل نفتح النسخة المخزنة
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  // باقي الملفات: من الكاش فوراً، وفي الخلفية بنحدّثه
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
