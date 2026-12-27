// Mục 12: trang chuyển hướng GitHub Pages giữ đường dẫn con + ?view=&m= + #.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const run = (file, u) => {
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'redirect', file), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const U = new URL(u); let out;
  new Function('location', 'navigator', 'window', js)({ pathname: U.pathname, search: U.search, hash: U.hash, replace: x => { out = x; } }, {}, {});
  return out;
};
test('12. index.html + 404.html chuyển đúng', () => {
  for (const f of ['index.html', '404.html']) {
    assert.strictEqual(run(f, 'https://neo-era.github.io/lighting-survey/?view=Hung&m=Q_1'), 'https://khaosat.lavipco.com/?view=Hung&m=Q_1');
    assert.strictEqual(run(f, 'https://neo-era.github.io/lighting-survey/huongdan.html#gps'), 'https://khaosat.lavipco.com/huongdan.html#gps');
    assert.strictEqual(run(f, 'https://neo-era.github.io/lighting-survey'), 'https://khaosat.lavipco.com/');
  }
});
