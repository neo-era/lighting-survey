// ═══════════════════════════════════════════════════════════════════
// Lưu file mọi nền tảng (v226)
// iPhone/iPad (Safari + PWA mở từ màn hình chính) BỎ QUA <a download> với blob URL
// → bấm "Xuất" không ra gì. Trên iOS dùng Web Share API: bảng Chia sẻ → "Lưu vào Tệp".
// navigator.share() đòi thao tác chạm còn hiệu lực; file bản vẽ dựng lâu (vài giây) nên
// thường đã hết → hiện thẻ "File đã sẵn sàng" để người dùng chạm thêm 1 lần.
// Máy tính / Android giữ nguyên cách tải cũ.
// ═══════════════════════════════════════════════════════════════════

// @@FILESAVE
// Chọn cách lưu (thuần, test được):
//   'anchor' — tải bằng <a download> (desktop/Android)
//   'share'  — gọi navigator.share ngay (iOS, còn thao tác chạm)
//   'sheet'  — iOS, hết thao tác chạm → hiện thẻ để chạm lưu
//   'open'   — iOS không chia sẻ được file → mở file ra tab (chạm giữ / Chia sẻ của Safari)
function _fsPlan(env) {
    env = env || {};
    if (!env.ios) return 'anchor';
    if (!env.canShare) return 'open';
    return env.active ? 'share' : 'sheet';
}
function _fsIsIOSUA(ua, platform, touchPoints) {
    ua = String(ua || '');
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    // iPadOS 13+ tự nhận là Mac
    return platform === 'MacIntel' && (touchPoints || 0) > 1;
}
function _fsMime(filename, fallback) {
    const ext = String(filename || '').toLowerCase().split('.').pop();
    const map = {
        pdf: 'application/pdf', zip: 'application/zip', dxf: 'application/dxf',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
        glb: 'model/gltf-binary', ifc: 'application/x-step', osc: 'application/xml'
    };
    return map[ext] || fallback || 'application/octet-stream';
}
function _fsSizeLabel(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
    return (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
}
// @@END_FILESAVE

function _fsIsIOS() {
    try { return _fsIsIOSUA(navigator.userAgent, navigator.platform, navigator.maxTouchPoints); }
    catch (e) { return false; }
}

function _fsAnchor(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    // ⚠ Không thu hồi URL quá sớm: Safari hỏi "Tải về?" rồi mới đọc blob.
    setTimeout(() => { try { URL.revokeObjectURL(url); a.remove(); } catch (e) {} }, 60000);
}

function _fsFile(blob, filename) {
    const type = blob.type || _fsMime(filename);
    try { return new File([blob], filename, { type: type }); } catch (e) { return null; }
}

function _fsCanShare(file) {
    try { return !!(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); }
    catch (e) { return false; }
}

async function _fsShare(file, filename) {
    try { await navigator.share({ files: [file], title: filename }); return 'ok'; }
    catch (e) {
        if (e && e.name === 'AbortError') return 'cancel';
        if (e && e.name === 'NotAllowedError') return 'gesture';
        return 'fail';
    }
}

function _fsOpen(blob) {
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 120000);
    return !!w;
}

function _fsCloseSheet() {
    const el = document.getElementById('fileSaveSheet');
    if (el) el.remove();
}

// Thẻ "File đã sẵn sàng" — chạm nút để mở bảng Chia sẻ (thao tác chạm mới)
function _fsShowSheet(blob, filename, file) {
    _fsCloseSheet();
    const el = document.createElement('div');
    el.id = 'fileSaveSheet';
    el.setAttribute('role', 'dialog');
    const title = document.createElement('div');
    title.className = 'fs-title';
    title.textContent = '📄 File đã sẵn sàng';
    const name = document.createElement('div');
    name.className = 'fs-name';
    name.textContent = filename + ' · ' + _fsSizeLabel(blob.size);
    const hint = document.createElement('div');
    hint.className = 'fs-hint';
    hint.textContent = 'Chạm "Lưu / Chia sẻ" rồi chọn "Lưu vào Tệp" (hoặc gửi Zalo, Mail…).';
    const row = document.createElement('div');
    row.className = 'fs-row';
    const btnSave = document.createElement('button');
    btnSave.type = 'button'; btnSave.className = 'fs-btn fs-primary';
    btnSave.textContent = '⬇ Lưu / Chia sẻ';
    btnSave.onclick = async () => {
        const r = await _fsShare(file, filename);
        if (r === 'ok') { _fsCloseSheet(); if (typeof displayInfo === 'function') displayInfo('✅ Đã gửi file: ' + filename); }
        else if (r === 'fail' || r === 'gesture') {
            if (!_fsOpen(blob) && typeof displayError === 'function') displayError('Không mở được bảng Chia sẻ — thử lại hoặc dùng máy tính.');
        }
    };
    const btnOpen = document.createElement('button');
    btnOpen.type = 'button'; btnOpen.className = 'fs-btn';
    btnOpen.textContent = 'Mở xem';
    btnOpen.onclick = () => { _fsOpen(blob); };
    const btnClose = document.createElement('button');
    btnClose.type = 'button'; btnClose.className = 'fs-btn';
    btnClose.textContent = 'Đóng';
    btnClose.onclick = _fsCloseSheet;
    row.appendChild(btnSave); row.appendChild(btnOpen); row.appendChild(btnClose);
    el.appendChild(title); el.appendChild(name); el.appendChild(hint); el.appendChild(row);
    document.body.appendChild(el);
}

// Lưu 1 file. Trả về cách đã dùng: 'anchor' | 'share' | 'sheet' | 'open'.
async function _fsSave(blob, filename) {
    if (!blob) return null;
    if (!(blob instanceof Blob)) blob = new Blob([blob], { type: _fsMime(filename) });
    const ios = _fsIsIOS();
    if (!ios) { _fsAnchor(blob, filename); return 'anchor'; }
    const file = _fsFile(blob, filename);
    const canShare = _fsCanShare(file);
    let active = true;
    try { if (navigator.userActivation) active = !!navigator.userActivation.isActive; } catch (e) {}
    const plan = _fsPlan({ ios: ios, canShare: canShare, active: active });
    if (plan === 'open') {
        if (!_fsOpen(blob)) _fsAnchor(blob, filename);
        return 'open';
    }
    if (plan === 'share') {
        const r = await _fsShare(file, filename);
        if (r === 'ok' || r === 'cancel') return 'share';
    }
    _fsShowSheet(blob, filename, file);
    return 'sheet';
}

// SheetJS workbook → file (thay XLSX.writeFile — hàm đó cũng dùng <a download>)
function _fsSaveXlsx(wb, filename) {
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return _fsSave(new Blob([buf], { type: _fsMime('x.xlsx') }), filename);
}

window._fsSave = _fsSave;
window._fsSaveXlsx = _fsSaveXlsx;
window._fsCloseSheet = _fsCloseSheet;
