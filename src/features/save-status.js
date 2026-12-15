// v224 — Trạng thái lưu marker: thanh nổi hiện từ lúc bấm Lưu cho tới khi sheet xác nhận.
// Lỗi thật 11/12/2026 (Goi2, Phúc): app ghi nhật ký "đã lưu" ngay khi bấm, không chờ GAS → ~50 trụ
// mất khi mạng chập chờn mà người khảo sát không biết. Giờ: nhật ký chỉ ghi khi lưu xong; lỗi thì
// thanh đỏ giữ nguyên + nút Thử lại; còn việc chưa lưu thì hỏi lại trước khi đóng app.
// Khối @@SAVESTATUS — phần thuần (_ssSummary) test được không cần DOM.

// @@SAVESTATUS-BEGIN
const SAVE_OK_HIDE_MS = 3500;
const _ssJobs = [];   // { row, name, opts, logType, logDetail, state: saving|ok|warn|fail|auth, reason, logged, t }

function _ssName(row) { return String((row && row[1]) || '').trim() || 'marker'; }
function _ssList(jobs) {
    const names = jobs.slice(0, 3).map(j => j.name);
    return names.join(', ') + (jobs.length > 3 ? '…' : '');
}
// Tóm tắt các việc đang theo dõi → nội dung thanh. Ưu tiên: đang lưu > lỗi > chờ đăng nhập > ảnh lỗi > xong.
function _ssSummary(jobs) {
    const by = s => jobs.filter(j => j.state === s);
    const saving = by('saving'), fail = by('fail'), auth = by('auth'), warn = by('warn'), ok = by('ok');
    const extra = (fail.length + auth.length) && saving.length ? ' · ' + (fail.length + auth.length) + ' trụ chưa lưu được' : '';
    if (saving.length) return {
        cls: 'saving', retry: false, close: false,
        text: (saving.length === 1 ? '⏳ Đang lưu ' + saving[0].name : '⏳ Đang lưu ' + saving.length + ' trụ (' + _ssList(saving) + ')') +
              ' lên sheet… đừng tắt app' + extra
    };
    if (fail.length) return {
        cls: 'fail', retry: true, close: true,
        text: fail.length === 1
            ? '⚠ Chưa lưu được ' + fail[0].name + ': ' + (fail[0].reason || 'lỗi không rõ')
            : '⚠ Chưa lưu được ' + fail.length + ' trụ (' + _ssList(fail) + '): ' + (fail[0].reason || 'lỗi không rõ')
    };
    if (auth.length) return {
        cls: 'fail', retry: false, close: false,
        text: '🔑 Phiên hết hạn — đăng nhập lại, app sẽ tự lưu ' + _ssList(auth)
    };
    if (warn.length) return {
        cls: 'warn', retry: true, close: true,
        text: '✓ Đã lưu ' + _ssList(warn) + ' — ⚠ ' + (warn[0].reason || 'ảnh chưa tải lên')
    };
    if (ok.length) return {
        cls: 'ok', retry: false, close: false,
        text: ok.length === 1 ? '✓ Đã lưu ' + ok[0].name + ' lên sheet' : '✓ Đã lưu ' + ok.length + ' trụ lên sheet'
    };
    return null;
}
function _ssHasUnsaved(jobs) { return jobs.some(j => j.state === 'saving' || j.state === 'fail' || j.state === 'auth'); }
// @@SAVESTATUS-END

function _ssRender() {
    let bar = document.getElementById('saveStatusBar');
    const sum = _ssSummary(_ssJobs);
    if (!sum) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'saveStatusBar';
        bar.setAttribute('role', 'status');
        bar.setAttribute('aria-live', 'polite');
        bar.innerHTML = '<span class="ss-text"></span>' +
            '<button type="button" class="ss-retry" onclick="_ssRetryAll()">Thử lại</button>' +
            '<button type="button" class="ss-close" onclick="_ssDismiss()" aria-label="Ẩn">✕</button>';
        document.body.appendChild(bar);
    }
    bar.className = 'ss-' + sum.cls;
    bar.querySelector('.ss-text').textContent = sum.text;
    bar.querySelector('.ss-retry').style.display = sum.retry ? '' : 'none';
    bar.querySelector('.ss-close').style.display = sum.close ? '' : 'none';
    bar.style.display = 'flex';
    _ssMarkMarkers();
}

// Viền đỏ nét đứt cho marker chưa lưu được (chỉ marker dạng icon — marker canvas ở zoom thấp không có _icon)
function _ssMarkMarkers() {
    if (typeof markers === 'undefined' || !Array.isArray(markers)) return;
    const unsaved = new Set(_ssJobs.filter(j => j.state === 'fail' || j.state === 'auth' || j.state === 'saving').map(j => j.row));
    markers.forEach(m => {
        const el = m && m.marker && m.marker._icon;
        if (el && el.classList) el.classList.toggle('ss-unsaved', unsaved.has(m.marker._rowRef));
    });
}

function _ssFinish(job, ok, reason, warn) {
    if (ok) {
        job.state = warn ? 'warn' : 'ok';
        job.reason = warn || '';
        if (!warn && job.opts) delete job.opts.imageSlots;   // ảnh đã lên → lần sau dùng đường dẫn trong row[12]
        if (!job.logged && job.logType && typeof _logAction === 'function') {
            job.logged = true;
            try { _logAction(job.logType, job.row, job.logDetail || {}); } catch (e) { console.warn('[save-status] log', e); }
        }
        if (!warn) {
            const t0 = job.t = Date.now();
            setTimeout(function() {
                if (job.t !== t0 || job.state !== 'ok') return;
                const i = _ssJobs.indexOf(job); if (i >= 0) _ssJobs.splice(i, 1);
                _ssRender();
            }, SAVE_OK_HIDE_MS);
        }
    } else {
        const inAuthQueue = /phiên/i.test(reason || '');
        job.state = inAuthQueue ? 'auth' : 'fail';
        job.reason = reason || 'mất kết nối mạng';
    }
    _ssRender();
}

// Lưu 1 marker có theo dõi trạng thái. Trả về true/false như syncRowToGAS.
async function _saveTracked(row, opts, logType, logDetail) {
    let job = _ssJobs.find(j => j.row === row);
    if (!job) { job = { row }; _ssJobs.push(job); }
    Object.assign(job, {
        name: _ssName(row), opts: Object.assign({}, opts || {}),
        logType: logType || job.logType || '', logDetail: logDetail || job.logDetail,
        state: 'saving', reason: '', t: Date.now()
    });
    _ssRender();
    let ok = false;
    try { ok = await syncRowToGAS(row, Object.assign({}, job.opts, { silent: true })); }
    catch (e) { syncRowToGAS.lastError = String((e && e.message) || e); }
    _ssFinish(job, ok, syncRowToGAS.lastError, ok ? syncRowToGAS.lastWarn : '');
    return ok;
}

async function _ssRetryAll() {
    const todo = _ssJobs.filter(j => j.state === 'fail' || j.state === 'warn');
    for (const j of todo) await _saveTracked(j.row, j.opts, j.logType, j.logDetail);
}
function _ssDismiss() {
    // Ẩn lỗi khỏi thanh — việc vẫn chưa lưu; nhắc lại một lần cho chắc
    const fails = _ssJobs.filter(j => j.state === 'fail' || j.state === 'warn');
    if (fails.some(j => j.state === 'fail') &&
        !confirm('Còn ' + fails.filter(j => j.state === 'fail').length + ' trụ CHƯA lưu lên sheet. Vẫn ẩn thông báo? (Trụ sẽ mất khi tải lại app)')) return;
    fails.forEach(j => { const i = _ssJobs.indexOf(j); if (i >= 0) _ssJobs.splice(i, 1); });
    _ssRender();
}
// Hàng đợi đăng nhập (auth.js) lưu lại xong → cập nhật thanh
function _ssAfterAuthRetry(row, ok) {
    const job = _ssJobs.find(j => j.row === row);
    if (job) _ssFinish(job, ok, typeof syncRowToGAS !== 'undefined' ? syncRowToGAS.lastError : '', ok && typeof syncRowToGAS !== 'undefined' ? syncRowToGAS.lastWarn : '');
}

window.addEventListener('beforeunload', function(e) {
    if (!_ssHasUnsaved(_ssJobs)) return;
    e.preventDefault();
    e.returnValue = 'Còn trụ chưa lưu lên sheet';
    return e.returnValue;
});
