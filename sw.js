const CACHE = 'lighting-survey-v226';

// Assets tĩnh pre-cache khi install (icon + ảnh mẫu + CAD blocks + title templates T21 + core modules)
const STATIC_ASSETS = [
  'images/1.png','images/2.png','images/3.png','images/4.png','images/5.png',
  'images/6.png','images/7.png','images/8.png','images/9.png','images/10.png',
  'images/blank.png','images/icon-192.png','images/icon-512.png',
  // Sprint 2 Modularize — 6 core modules extracted từ index.html
  'src/styles/app.css',
  'lib/qrcode.js',
  'src/core/text.js',
  'src/core/utils.js',
  'src/core/parent-ref.js',
  'src/core/vn2000.js',
  'src/core/dxf-utils.js',
  'src/core/cad-drawing.js',
  'src/core/mst.js',
  'src/core/cad-symlib.js',
  'src/core/cad-titleblock-qbt.js',
  'src/core/cad-titleblock-akt.js',
  'src/core/cad-rotate.js',
  'src/core/pole3d.js',
  'src/features/dxf3d.js',
  'src/features/twin3d.js',
  'src/features/view3d.js',
  'src/features/cable.js',
  'src/features/media.js',
  'src/features/backup.js',
  'src/core/perms.js',
  'src/features/auth.js',
  'src/features/save-status.js',
  'src/features/app-settings.js',
  'src/features/file-save.js',
  'src/features/user-admin.js',
  'src/features/cable-check.js',
  'src/features/align-route.js',
  'src/features/route-summary.js',
  'assets/templates/mau-tonghop-tuyen.xlsx',
  'assets/templates/mau-webdialux.xlsx',
  'src/features/cad-export.js',
  'src/features/osm.js',
  'src/features/osm-prebuilt.js',
  'src/features/custom-roads.js',
  'src/features/marker-qr.js',
  'src/features/mst-ui.js',
  'src/features/data-tools.js',
  'src/features/cad-overlay.js',
  'src/features/report.js',
  'src/features/daily-report.js',
  'src/features/csv-import.js',
  'src/features/print.js',
  // T21 CAD Generator — 8 placeholder blocks (kỹ sư CAD sẽ thay file sau)
  'assets/dxf-blocks/pole_stk_1l.dxf',
  'assets/dxf-blocks/pole_stk_2l.dxf',
  'assets/dxf-blocks/pole_tt.dxf',
  'assets/dxf-blocks/pole_htlt.dxf',
  'assets/dxf-blocks/pole_ttlt.dxf',
  'assets/dxf-blocks/cabinet_noi.dxf',
  'assets/dxf-blocks/cabinet_ngam.dxf',
  'assets/dxf-blocks/north_arrow.dxf',
  // T21 Phase B — 3 title block templates với ATTDEF
  'assets/dxf-templates/title_state.dxf',
  'assets/dxf-templates/title_consulting.dxf',
  'assets/dxf-templates/title_contractor.dxf',
  // Ranh hành chính offline — sinh bằng scripts/build-ranh.py (OSM admin_level=6)
  'data/ranh/index.json',
  'data/ranh/hcm.json',
  'data/ranh/tayninh.json',
  // Nền OSM đường dựng sẵn — chỉ pre-cache index (nhỏ); tile tải theo nhu cầu rồi cache-first qua handler same-origin
  'data/osm-roads/index.json.gz',
];

// CDN libraries cache riêng — cache-first, không pre-install (tải lần đầu rồi cache)
const CDN_HOSTS = [
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'unpkg.com',
  'code.jquery.com',
  'netdna.bootstrapcdn.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];
const CDN_CACHE = 'cdn-libs-v2';

self.addEventListener('install', e => {
  e.waitUntil(
    // cache:'reload' — precache bỏ qua cache HTTP của trình duyệt → bản offline luôn là file mới nhất
    caches.open(CACHE).then(c => Promise.allSettled(
      STATIC_ASSETS.map(u => c.add(new Request(u, { cache: 'reload' })))
    ))
  );
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== CACHE && k !== 'map-tiles-v1' && k !== CDN_CACHE)
          .map(k => caches.delete(k))
    )).then(() => {
      // v2 fix: cache-first fallback qua network nếu response không ok
      // (dùng ignoreSearch để clear cả URL có query string cũ)
      return caches.open(CDN_CACHE);
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  const url = e.request.url;

  // Luôn fetch mới: Google Sheet CSV + GAS (dữ liệu thay đổi liên tục)
  if (url.includes('docs.google.com') || url.includes('script.google.com')) {
    e.respondWith(fetch(e.request));
    return;
  }

  // Network-first cho HTML — luôn lấy code mới, fallback cache khi offline.
  // cache:'no-store' để BỎ QUA cả cache HTTP trình duyệt lẫn edge-cache (GitHub Pages/Fastly),
  // tránh chạy HTML cũ sau deploy (chỉ no-store mới ép edge revalidate về origin).
  if (e.request.mode === 'navigate' ||
      url.endsWith('.html') ||
      url.endsWith('/lighting-survey/') ||
      url.endsWith('/lighting-survey')) {
    e.respondWith(
      fetch(e.request.url, { cache: 'no-store' })
        .then(res => {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
          return res;
        })
        .catch(() => caches.match(e.request))
    );
    return;
  }

  // App shell JS/CSS same-origin: network-first + revalidate (cache:'no-cache') — luôn chạy code mới
  // sau deploy (304 khi không đổi, rất nhẹ), KHÔNG để cache HTTP/SW giữ file cũ. Offline → fallback cache.
  // (Không áp cho data/*.json.gz — nền OSM lớn, bất biến tới khi rebuild → vẫn cache-first ở nhánh cuối.)
  try {
    const u2 = new URL(url);
    if (u2.origin === self.location.origin && /\.(js|css)$/.test(u2.pathname)) {
      e.respondWith(
        fetch(new Request(e.request, { cache: 'no-cache' }))
          .then(res => {
            if (res && res.ok) { const clone = res.clone(); caches.open(CACHE).then(c => c.put(e.request, clone)); }
            return res;
          })
          .catch(() => caches.match(e.request))
      );
      return;
    }
  } catch (_) {}

  // Map tiles: cache-first, tối đa 300 tile
  if (url.includes('tile.openstreetmap.org') ||
      url.includes('google.com/vt') ||
      url.includes('basemaps.cartocdn.com')) {
    e.respondWith(
      caches.open('map-tiles-v1').then(async c => {
        const cached = await c.match(e.request);
        if (cached) return cached;
        const res = await fetch(e.request);
        if (res.ok) {
          const keys = await c.keys();
          if (keys.length > 300) await c.delete(keys[0]);
          c.put(e.request, res.clone());
        }
        return res;
      })
    );
    return;
  }

  // CDN libraries (JS/CSS/fonts): cache-first, sau lần tải đầu luôn dùng cache
  try {
    const host = new URL(url).hostname;
    if (CDN_HOSTS.some(h => host === h || host.endsWith('.' + h))) {
      e.respondWith(
        caches.open(CDN_CACHE).then(async c => {
          const cached = await c.match(e.request);
          if (cached) return cached;
          const res = await fetch(e.request);
          if (res.ok) c.put(e.request, res.clone());
          return res;
        })
      );
      return;
    }
  } catch (_) {}

  // Ảnh icon và assets tĩnh: cache-first, lưu lại response same-origin.
  // Không lưu thì file nào pre-cache lỗi sẽ không bao giờ dùng offline được.
  e.respondWith(
    caches.match(e.request).then(r => {
      if (r) return r;
      return fetch(e.request).then(res => {
        try {
          if (res.ok && e.request.method === 'GET' &&
              new URL(url).origin === self.location.origin) {
            const clone = res.clone();
            caches.open(CACHE).then(c => c.put(e.request, clone));
          }
        } catch (_) {}
        return res;
      });
    })
  );
});
