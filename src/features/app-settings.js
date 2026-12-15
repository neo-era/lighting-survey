// v225 — ⚙ Cài đặt (nút bánh răng trong bảng điều khiển ☰): gom các thông số kỹ thuật chỉnh được
// về một chỗ — độ phân giải/dung lượng ảnh, ghi chữ lên ảnh, ngưỡng hỏi lại RTK, thời gian chờ mạng,
// cỡ chữ popup. Lưu theo từng máy (localStorage 'app_settings'); thiếu/sai giá trị → mặc định.
// Nạp TRƯỚC khối script chính: index.html khởi tạo IMG_MAX_SIDE… bằng appSetting(…).
// Khối @@APPSETTINGS — phần thuần (_appSettingsSanitize) test được không cần DOM.

// @@APPSETTINGS-BEGIN
const APP_SETTINGS_SPEC = [
    { group: '📷 Ảnh khảo sát', items: [
        { key: 'imgMaxSide', label: 'Độ phân giải ảnh (cạnh dài)', def: 1600,
          opts: [[1024, '1024 px — nhẹ nhất'], [1280, '1280 px'], [1600, '1600 px — mặc định'], [2048, '2048 px — nét nhất']],
          hint: '1600 px đủ đọc nhãn thiết bị chụp cận và in báo cáo khổ 13,5 cm.' },
        { key: 'imgMaxKB', label: 'Dung lượng tối đa mỗi ảnh', def: 300,
          opts: [[150, '150 KB — mạng yếu'], [300, '300 KB — mặc định'], [500, '500 KB'], [800, '800 KB — giữ chi tiết']],
          hint: 'Vượt trần thì app hạ chất lượng JPEG trước, rồi mới thu nhỏ ảnh (không dưới 1024 px).' },
        { key: 'imgStamp', label: 'Ghi tên trụ, toạ độ, giờ lên ảnh', def: true, type: 'bool',
          hint: 'Ảnh tách khỏi bảng dữ liệu vẫn biết chụp trụ nào, ở đâu, lúc nào.' }
    ]},
    { group: '🛰 GPS', items: [
        { key: 'rtkConfirmM', label: 'Chế độ RTK: hỏi lại khi sai số vượt', def: 0.5,
          opts: [[0.1, '±0,1 m — chặt'], [0.5, '±0,5 m — mặc định (RTK FLOAT)'], [1, '±1 m'], [2, '±2 m']],
          hint: 'Ngưỡng chấp nhận và thời gian chờ GPS chỉnh ở mục "Thiết bị GPS" trong bảng điều khiển.' }
    ]},
    { group: '💾 Lưu dữ liệu', items: [
        { key: 'saveTimeoutS', label: 'Thời gian chờ mạng khi lưu', def: 60,
          opts: [[30, '30 giây'], [60, '60 giây — mặc định'], [120, '120 giây — mạng rất yếu']],
          hint: 'Quá thời gian thì báo lỗi để bấm Thử lại. Tải ảnh được chờ gấp đôi.' }
    ]},
    { group: '🖥 Hiển thị', items: [
        { key: 'popupScale', label: 'Cỡ chữ khung thông tin trụ', def: 1,
          opts: [[0.9, 'Nhỏ'], [1, 'Vừa — mặc định'], [1.15, 'Lớn']],
          hint: 'Khung luôn co theo màn hình; chữ lớn thì cuộn trong khung.' }
    ]}
];
const APP_SETTINGS_KEY = 'app_settings';

function _appSettingsDefaults() {
    const d = {};
    APP_SETTINGS_SPEC.forEach(g => g.items.forEach(it => { d[it.key] = it.def; }));
    return d;
}
// Chỉ nhận giá trị nằm trong danh sách cho phép; mọi thứ khác → mặc định
function _appSettingsSanitize(raw) {
    const out = _appSettingsDefaults();
    const src = (raw && typeof raw === 'object') ? raw : {};
    APP_SETTINGS_SPEC.forEach(g => g.items.forEach(it => {
        if (!(it.key in src)) return;
        const v = src[it.key];
        if (it.type === 'bool') { if (typeof v === 'boolean') out[it.key] = v; else if (v === 'true' || v === 'false') out[it.key] = (v === 'true'); return; }
        const n = Number(v);
        if (it.opts.some(o => o[0] === n)) out[it.key] = n;
    }));
    return out;
}
// @@APPSETTINGS-END

let _appSettings = (function () {
    try { return _appSettingsSanitize(JSON.parse(localStorage.getItem(APP_SETTINGS_KEY) || '{}')); }
    catch (e) { return _appSettingsDefaults(); }
})();
function appSetting(key) { return _appSettings[key]; }

// Đẩy giá trị sang các biến dùng lúc chạy (khai báo ở khối script chính)
function _applyAppSettings() {
    const s = _appSettings;
    try { if (typeof IMG_MAX_SIDE !== 'undefined') IMG_MAX_SIDE = s.imgMaxSide; } catch (e) {}
    try { if (typeof IMG_MAX_BYTES !== 'undefined') IMG_MAX_BYTES = s.imgMaxKB * 1024; } catch (e) {}
    try { if (typeof RTK_CONFIRM_MAX_M !== 'undefined') RTK_CONFIRM_MAX_M = s.rtkConfirmM; } catch (e) {}
    try { if (typeof SAVE_TIMEOUT_ROW_MS !== 'undefined') { SAVE_TIMEOUT_ROW_MS = s.saveTimeoutS * 1000; SAVE_TIMEOUT_IMAGE_MS = s.saveTimeoutS * 2000; } } catch (e) {}
    try { document.documentElement.style.setProperty('--pc-zoom', String(s.popupScale)); } catch (e) {}
}

function _appSettingsSave(next) {
    _appSettings = _appSettingsSanitize(next);
    try { localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(_appSettings)); } catch (e) { console.warn('[settings] lưu lỗi', e); }
    _applyAppSettings();
}

function _appSettingsEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function openAppSettings() {
    if (typeof closeControlsModal === 'function') closeControlsModal();
    let ov = document.getElementById('appSettingsModal');
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'appSettingsModal';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        ov.setAttribute('aria-labelledby', 'appSettingsTitle');
        ov.addEventListener('click', e => { if (e.target === ov) closeAppSettings(); });
        document.body.appendChild(ov);
    }
    const s = _appSettings;
    const rows = APP_SETTINGS_SPEC.map(g =>
        '<div class="as-group"><div class="as-group-title">' + _appSettingsEsc(g.group) + '</div>' +
        g.items.map(it => {
            const id = 'as_' + it.key;
            const ctl = it.type === 'bool'
                ? '<label class="as-switch"><input type="checkbox" id="' + id + '"' + (s[it.key] ? ' checked' : '') + '><span>' + _appSettingsEsc(it.label) + '</span></label>'
                : '<label class="as-label" for="' + id + '">' + _appSettingsEsc(it.label) + '</label>' +
                  '<select id="' + id + '" class="as-select">' +
                  it.opts.map(o => '<option value="' + o[0] + '"' + (Number(s[it.key]) === o[0] ? ' selected' : '') + '>' + _appSettingsEsc(o[1]) + '</option>').join('') +
                  '</select>';
            return '<div class="as-item">' + ctl + (it.hint ? '<div class="as-hint">' + _appSettingsEsc(it.hint) + '</div>' : '') + '</div>';
        }).join('') + '</div>'
    ).join('');
    ov.innerHTML =
        '<div class="as-card">' +
          '<div class="as-head"><h3 id="appSettingsTitle">⚙ Cài đặt</h3>' +
          '<button type="button" class="as-x" onclick="closeAppSettings()" aria-label="Đóng">✕</button></div>' +
          '<div class="as-body">' + rows +
          '<div class="as-note">Cài đặt lưu riêng trên máy này. Ảnh đã lưu trước đó không thay đổi.</div></div>' +
          '<div class="as-foot">' +
            '<button type="button" class="as-btn ghost" onclick="_appSettingsReset()">Khôi phục mặc định</button>' +
            '<button type="button" class="as-btn primary" onclick="_appSettingsSubmit()">Lưu</button>' +
          '</div>' +
        '</div>';
    ov.style.display = 'flex';
    setTimeout(() => { const f = ov.querySelector('select,input'); if (f) f.focus(); }, 30);
}
function closeAppSettings() {
    const ov = document.getElementById('appSettingsModal');
    if (ov) ov.style.display = 'none';
}
function _appSettingsSubmit() {
    const next = {};
    APP_SETTINGS_SPEC.forEach(g => g.items.forEach(it => {
        const el = document.getElementById('as_' + it.key);
        if (!el) return;
        next[it.key] = it.type === 'bool' ? !!el.checked : Number(el.value);
    }));
    _appSettingsSave(next);
    closeAppSettings();
    if (typeof displayInfo === 'function') displayInfo('Đã lưu cài đặt.');
}
function _appSettingsReset() {
    _appSettingsSave({});
    openAppSettings();
    if (typeof displayInfo === 'function') displayInfo('Đã khôi phục cài đặt mặc định.');
}
document.addEventListener('keydown', e => {
    const ov = document.getElementById('appSettingsModal');
    if (e.key === 'Escape' && ov && ov.style.display !== 'none') closeAppSettings();
});
_applyAppSettings();   // lúc nạp: chỉ cỡ chữ popup có tác dụng; biến ảnh/GPS/lưu do index.html khởi tạo bằng appSetting()
