// v221 — bỏ Mapbox: không còn tile/token Mapbox, nền mặc định = Google Maps.
// Run: node tests/no-mapbox.test.mjs
import { appSource } from '../tools/app-source.cjs';
import fs from 'fs';
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n); };
const src = appSource();
const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
ok('không còn api.mapbox.com trong app', !/api\.mapbox\.com/i.test(src));
ok('không còn token Mapbox (pk.eyJ…)', !/pk\.eyJ/.test(src));
ok('không còn lớp "Mapbox" trong danh sách nền', !/Mapbox/.test(src));
ok('sw.js không nhắc mapbox', !/mapbox/i.test(sw));
const init = src.slice(src.indexOf('function initializeMap()'), src.indexOf('function initializeMap()') + 4000);
ok('nền mặc định = Google Maps', /googleMap\.addTo\(map\)/.test(init));
console.log(`\n=== Result: ${pass} pass / ${fail} fail ===`);
if (fail) process.exit(1);
