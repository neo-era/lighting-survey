// Auto MST — trụ nằm sát tim đường OSM (lệch ±1–2 m) không bị coi là băng đường (v217).
// Ca thật: Tân Khai T1-CSxx — trụ cách đều 30 m, sát tim OSM → "tránh băng qua đường" nhảy cóc 60 m.
// Run: node tests/mst-road-onaxis.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const sb = loadAppSandbox();
ok('sandbox nạp index.html không lỗi', sb.errors.length === 0, sb.errors);
const W = sb.ctx;
const drivable = t => !!t.highway;
const road = { coords: [[106.0, 10.0], [106.01, 10.0]], tags: { highway: 'tertiary', name: 'ĐT 741' } };
const M = 1 / 111320;   // 1 m theo vĩ độ
const P = (name, lat, lon) => ({ name, lat, lon });
const cnt = W._mstRoadCrossCounter([road], drivable);

ok('trụ lệch +1 m / −1 m quanh tim → 0', cnt(P('a', 10 + 1 * M, 106.001), P('b', 10 - 1 * M, 106.0013)) === 0);
ok('trụ lệch +2,5 m / −0,5 m → 0', cnt(P('a', 10 + 2.5 * M, 106.001), P('b', 10 - 0.5 * M, 106.0013)) === 0);
ok('vẫn tính băng đường thật: +6 m / −6 m → 1', cnt(P('a', 10 + 6 * M, 106.001), P('b', 10 - 6 * M, 106.001)) === 1);
ok('một trụ sát tim (1 m), trụ kia xa (15 m) bên kia → 0 (không rõ bên)', cnt(P('a', 10 + 1 * M, 106.001), P('b', 10 - 15 * M, 106.0012)) === 0);

// 20 trụ cách đều 30 m dọc tim, lệch xen kẽ ±1,5 m → MST có phạt vẫn ra chuỗi liền, không nhảy cóc
const N = [];
for (let i = 0; i < 20; i++) N.push({ name: 'CS' + (i + 1), lat: 10 + (i % 2 ? -1.5 : 1.5) * M, lon: 106.001 + i * 30 * M * 1.0154, isRoot: i === 0 });
for (const algo of ['_mstPrim', '_mstNearestChain']) {
    const es = W[algo](N, { cross: cnt, penalty: 200 });
    const jumps = es.filter(e => Math.abs(+e.from.slice(2) - +e.to.slice(2)) !== 1);
    ok(`${algo}: trụ sát tim → chuỗi liền, không đoạn nhảy cóc`, jumps.length === 0, jumps.map(e => e.from + '>' + e.to));
    ok(`${algo}: không đoạn nào bị tính băng đường`, es.every(e => !e.cross));
}

console.log('\n=== Result:', pass, 'pass /', fail, 'fail ===');
process.exit(fail > 0 ? 1 : 0);
