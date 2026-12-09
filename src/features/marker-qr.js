// Mã QR cho trụ đèn / tủ điều khiển — nút "Mã QR" trong popup → modal (phương án C: thẻ gọn + in cả tủ).
// QR = link deep-link mở app tới đúng marker (?view=<sheet>&m=<id>&t=&k=&p=) + tên/loại/CS đọc được.
// Quét → public view zoom + mở popup. Lưu ảnh PNG / In nhãn / In loạt cả tủ / Sao chép link.
// Tái dùng _loadShareQrLib + QRCode (qrcodejs) sẵn có. Classic script. Hàm thuần trong @@MARKERQR_START/END.
// Xem docs/design-marker-qr.md.

        // ─────────────────────────────────────────────────────────────
        // Phần thuần — test trích qua @@MARKERQR
        // ─────────────────────────────────────────────────────────────
        // @@MARKERQR_START
        // Link deep-link tới 1 marker. opts {t,k,p} = tóm tắt đọc được (tên/loại đèn/công suất), cắt ≤40 ký tự.
        function _mqShareLink(origin, pathname, sheet, id, opts) {
            opts = opts || {};
            let u = (origin || '') + (pathname || '') + '?view=' + encodeURIComponent(sheet || '');
            if (id) u += '&m=' + encodeURIComponent(id);
            const add = (k, v) => { if (v) u += '&' + k + '=' + encodeURIComponent(String(v).slice(0, 40)); };
            add('t', opts.t); add('k', opts.k); add('p', opts.p);
            return u;
        }
        // Caption chữ cho thẻ/nhãn: tên (row[1]), phụ = loại đèn[10] · công suất[11] · Tủ[7], id[0].
        function _mqCaption(row) {
            row = row || [];
            const name = String(row[1] || '').trim() || '(không tên)';
            const ld = String(row[10] || '').trim(), cs = String(row[11] || '').trim(), tu = String(row[7] || '').trim();
            const parts = [];
            if (ld) parts.push(ld);
            if (cs) parts.push(cs);
            if (tu) parts.push('Tủ ' + tu);
            return { name, sub: parts.join(' · '), id: String(row[0] || '').trim() };
        }
        // Tên file ảnh QR, sanitize ký tự cấm + khoảng trắng → '_'.
        function _mqFilename(row) {
            row = row || [];
            const base = (String(row[0] || row[1] || 'qr').trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 48)) || 'qr';
            return 'QR-' + base + '.png';
        }
        // Đọc tham số marker ?m= từ query.
        function _mqParseMarker(search) {
            try { return (new URLSearchParams(search || '').get('m') || '').trim(); } catch (e) { return ''; }
        }
        // {t,k,p} cho link từ row (tên, loại đèn, công suất).
        function _mqSummaryOpts(row) {
            row = row || [];
            return { t: String(row[1] || '').trim(), k: String(row[10] || '').trim(), p: String(row[11] || '').trim() };
        }
        // v218 — Nội dung QR = thông tin đầy đủ của marker (chữ, đọc được khi quét không cần mạng) + link ở dòng cuối.
        // Bỏ trường rỗng, Người KS (thông tin cá nhân) và link ảnh (dài). opts {typeLabel, stateLabel}.
        // v219 — opts.tier: 'full' (mặc định) | 'gon' (bỏ trường phụ) | 'min' (tên + tủ + đèn). Luôn giữ link dòng cuối.
        function _mqQrText(row, link, opts) {
            row = row || []; opts = opts || {};
            const tier = opts.tier || 'full', full = tier === 'full', gon = tier !== 'min';
            const v = i => String(row[i] == null ? '' : row[i]).replace(/\s+/g, ' ').trim();
            const num = i => v(i).replace(',', '.');
            const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
            const t = parseInt(v(6), 10), isCab = t === 5 || t === 6;
            const out = [(isCab ? 'TỦ ĐIỀU KHIỂN: ' : 'TRỤ: ') + (v(1) || '(không tên)')];
            const add = (lbl, val) => { if (val) out.push(lbl + ': ' + val); };
            if (gon) add('ID', v(0));
            if (gon) add('Loại', opts.typeLabel || '');
            add('Tủ ĐK', isCab ? '' : v(7));
            if (full) add('Loại trụ', v(8) !== (opts.typeLabel || '') ? v(8) : '');
            if (full) add('Loại cần', v(9));
            if (full) add('Chiều cao', v(27) ? v(27) + ' m' : '');
            const den = [v(10), v(11)].filter(Boolean).join(' ');
            add('Đèn', den ? den + (v(21) && v(21) !== '1' ? ' x ' + v(21) + ' bóng' : '') : (v(21) ? v(21) + ' bóng' : ''));
            if (full) add('Pha', v(26));
            if (full) add('Mã PE', v(16));
            if (gon) add('Địa chỉ', cut([isCab ? [v(30), v(17)].filter(Boolean).join(' ') : v(17), v(18)].filter(Boolean).join(', '), full ? 200 : 60));
            if (gon && num(2) && num(3)) out.push('Toạ độ: ' + num(2) + ', ' + num(3));
            if (full && v(19) && v(20)) out.push('VN2000: X ' + v(19) + ' / Y ' + v(20));
            if (full && v(14)) {
                const cap = v(22) === 'ngam' ? 'ngầm' : v(22) === 'noi' ? 'nổi' : '';
                out.push('Cáp từ: ' + v(14) + (v(15) ? ' (' + v(15) + ' m)' : '') + (cap ? ', ' + cap : ''));
            }
            if (full) add('Cáp', cut(v(28), 60));
            if (gon) add('Trạng thái', opts.stateLabel || v(29));
            if (full) add('Ghi chú', cut(v(4), 120));
            if (link) out.push(link);
            return out.join('\n');
        }
        // Các bản nội dung QR từ đầy đủ → gọn → tối thiểu (bỏ bản trùng). Dùng cho _mqQrTryLevels.
        function _mqQrTexts(row, link, opts) {
            opts = opts || {};
            const out = [];
            for (const tier of ['full', 'gon', 'min']) {
                const t = _mqQrText(row, link, Object.assign({}, opts, { tier }));
                if (out.indexOf(t) < 0) out.push(t);
            }
            return out;
        }
        // Tạo QR: mỗi bản (đầy đủ → gọn → tối thiểu) thử mức M → L; hết chỗ → chỉ link. make(text, level) ném lỗi khi tràn.
        // texts: chuỗi hoặc mảng. Trả 'text' (bản đầu) | 'short' (bản rút gọn) | 'link' | null.
        function _mqQrTryLevels(make, texts, link) {
            const list = Array.isArray(texts) ? texts : [texts];
            for (let i = 0; i < list.length; i++) {
                for (const lv of ['M', 'L']) { try { make(list[i], lv); return i === 0 ? 'text' : 'short'; } catch (e) {} }
            }
            try { make(link, 'M'); return 'link'; } catch (e) {}
            return null;
        }
        // @@MARKERQR_END

        // ─────────────────────────────────────────────────────────────
        // Runtime: modal + render QR + lưu/in/copy + batch + deep-link focus
        // ─────────────────────────────────────────────────────────────
        let _mqCurrent = null;   // { row, link, cap }

        function _mqToast(msg, err) {
            if (err && typeof displayError === 'function') return displayError(msg);
            if (typeof displayInfo === 'function') return displayInfo(msg);
        }
        function _mqEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
        function _mqSheet() { return (typeof currentSheet !== 'undefined' && currentSheet) ? currentSheet : 'DanhSachTru'; }
        // Link ngắn (view + m) — thông tin đã nằm trong phần chữ của QR.
        function _mqLinkFor(row) {
            const id = String(row[0] || '').trim() || String(row[1] || '').trim();
            return _mqShareLink(location.origin, location.pathname, _mqSheet(), id, {});
        }
        function _mqLabels(row) {
            const t = parseInt(row[6], 10);
            const typeLabel = (typeof TYPE_CONFIG !== 'undefined' && TYPE_CONFIG[t]) ? TYPE_CONFIG[t].label : '';
            let stateLabel = '';
            const st = String(row[29] || '').trim();
            if (st) {
                const o = Array.from(document.querySelectorAll('#markerTrangThaiSelect option') || []).find(x => x.value === st);
                stateLabel = o ? o.textContent.trim() : st;
            }
            return { typeLabel, stateLabel };
        }
        function _mqTextFor(row, link) { return _mqQrTexts(row, link, _mqLabels(row)); }
        // Vẽ QR vào box: chữ đầy đủ → gọn → tối thiểu (luôn kèm link); không vừa → chỉ link. Trả 'text' | 'short' | 'link' | null.
        function _mqDrawQr(box, text, link, size) {
            return _mqQrTryLevels((txt, lv) => {
                box.innerHTML = '';
                new QRCode(box, { text: txt, width: size, height: size, correctLevel: QRCode.CorrectLevel[lv] });
            }, text, link);
        }

        function _mqInjectUI() {
            if (document.getElementById('mqModal')) return;
            const css = document.createElement('style');
            css.textContent = `
              #mqModal{display:none;position:fixed;inset:0;z-index:9700;align-items:center;justify-content:center;
                background:rgba(2,6,23,.55);padding:16px;padding-bottom:calc(16px + env(safe-area-inset-bottom))}
              #mqCard{width:100%;max-width:320px;background:var(--panel,#fff);color:var(--ink,#0f172a);
                border:1px solid var(--line,#e2e8f0);border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,.4);
                padding:16px;max-height:92vh;max-height:calc(100dvh - 24px);overflow:auto}
              #mqCard .hd{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14.5px;margin-bottom:12px}
              #mqCard .hd .x{margin-left:auto;border:none;background:transparent;font-size:20px;line-height:1;
                color:var(--muted,#64748b);cursor:pointer;min-width:44px;min-height:44px}
              /* Màn ngang (thấp): QR trái, thông tin+nút phải — tránh cắt nút */
              @media (orientation:landscape) and (max-height:540px){
                #mqCard{max-width:600px}
                #mqBody{display:flex;gap:16px;align-items:center}
                #mqRight{flex:1;min-width:0}
                #mqCard #mqQr{width:212px;height:212px}
                #mqCard #mqQr img,#mqCard #mqQr canvas{width:196px!important;height:196px!important}
                #mqCard .cap{margin:0 0 10px;text-align:left}
              }
              #mqQr{width:256px;max-width:100%;height:256px;margin:0 auto;background:#fff;border-radius:10px;padding:8px;
                display:flex;align-items:center;justify-content:center;font-size:12px;color:#64748b}
              #mqQr img,#mqQr canvas{width:240px!important;height:240px!important;max-width:100%;display:block}
              #mqCard .cap{text-align:center;margin:12px 0}
              #mqCard .cap .nm{font-weight:700;font-size:14px}
              #mqCard .cap .sub{color:var(--muted,#64748b);font-size:12.5px;margin-top:1px}
              #mqCard .cap .id{font-family:ui-monospace,monospace;font-size:11.5px;color:var(--brand,#2563eb);margin-top:3px}
              #mqActs{display:flex;gap:7px}
              #mqActs .pill{flex:1;border:none;border-radius:10px;padding:10px 6px;font-size:12px;font-weight:600;
                cursor:pointer;display:inline-flex;gap:5px;align-items:center;justify-content:center;min-height:44px}
              #mqActs .pill.ghost{background:transparent;color:var(--ink,#0f172a);border:1px solid var(--line,#e2e8f0)}
              #mqActs .pill.go{background:var(--brand,#2563eb);color:#fff}
              #mqBatch{margin-top:12px;border-top:1px dashed var(--line,#e2e8f0);padding-top:11px;display:none;
                align-items:center;gap:8px;font-size:12px;color:var(--muted,#64748b)}
              #mqBatch button{margin-left:auto;border:1px solid #7c3aed;color:#7c3aed;background:transparent;
                border-radius:9px;padding:9px 11px;font-size:12px;font-weight:700;cursor:pointer;min-height:44px}
            `;
            document.head.appendChild(css);
            const m = document.createElement('div');
            m.id = 'mqModal';
            m.innerHTML =
                '<div id="mqCard" role="dialog" aria-label="Mã QR">' +
                  '<div class="hd">📱 Mã QR<button class="x" id="mqX" title="Đóng" aria-label="Đóng">×</button></div>' +
                  '<div id="mqBody">' +
                    '<div id="mqQr">Đang tạo QR…</div>' +
                    '<div id="mqRight">' +
                      '<div class="cap"><div class="nm" id="mqName"></div><div class="sub" id="mqSub"></div><div class="id" id="mqId"></div></div>' +
                      '<div id="mqActs">' +
                        '<button class="pill ghost" id="mqSave">⬇ Ảnh</button>' +
                        '<button class="pill ghost" id="mqPrint">🖨 In</button>' +
                        '<button class="pill go" id="mqCopy">🔗 Link</button>' +
                      '</div>' +
                      '<div id="mqBatch"><span id="mqBatchLbl"></span><button id="mqBatchBtn">🖨 In loạt</button></div>' +
                    '</div>' +
                  '</div>' +
                '</div>';
            document.body.appendChild(m);
            // đóng: nút ×, chạm nền, Esc
            document.getElementById('mqX').onclick = _mqClose;
            m.addEventListener('click', e => { if (e.target === m) _mqClose(); });
            document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.style.display === 'flex') _mqClose(); });
            document.getElementById('mqSave').onclick = _mqSaveImage;
            document.getElementById('mqPrint').onclick = _mqPrintLabel;
            document.getElementById('mqCopy').onclick = _mqCopyLink;
            document.getElementById('mqBatchBtn').onclick = _mqPrintBatch;
        }

        function _mqClose() { const m = document.getElementById('mqModal'); if (m) m.style.display = 'none'; }

        function _mqOpen() {
            const row = (typeof _currentPopupRow !== 'undefined') ? _currentPopupRow : null;
            if (!row) { _mqToast('Chưa chọn trụ/tủ.', true); return; }
            _mqInjectUI();
            const link = _mqLinkFor(row);
            const cap = _mqCaption(row);
            _mqCurrent = { row, link, cap, text: _mqTextFor(row, link) };
            document.getElementById('mqName').textContent = cap.name;
            document.getElementById('mqSub').textContent = cap.sub;
            document.getElementById('mqId').textContent = cap.id ? ('ID: ' + cap.id) : '';
            // batch: đếm trụ cùng tủ
            const tu = String(row[7] || '').trim();
            const batch = document.getElementById('mqBatch');
            if (tu && Array.isArray(loadedData)) {
                const n = loadedData.slice(1).filter(r => String(r[7] || '').trim() === tu).length;
                if (n > 1) {
                    document.getElementById('mqBatchLbl').textContent = 'In nhãn QR cả tủ ' + tu + ' (' + n + ')';
                    batch.style.display = 'flex';
                } else batch.style.display = 'none';
            } else batch.style.display = 'none';
            document.getElementById('mqModal').style.display = 'flex';
            _mqRenderQr(_mqCurrent.text, link);
        }
        window._mqOpen = _mqOpen;

        async function _mqRenderQr(text, link) {
            const box = document.getElementById('mqQr');
            if (!box) return;
            box.textContent = 'Đang tạo QR…';
            try {
                if (typeof _loadShareQrLib === 'function') await _loadShareQrLib();
                if (typeof QRCode === 'undefined') throw new Error('no QRCode');
                const used = _mqDrawQr(box, text, link, 260);
                if (!used) throw new Error('overflow');
                if (used === 'link') _mqToast('Không tạo được QR có chữ — QR chỉ chứa link.');
            } catch (e) {
                box.textContent = 'Không tạo được QR — cần mạng lần đầu để tải thư viện.';
            }
        }

        function _mqDataUrl(box) {
            if (!box) return null;
            const c = box.querySelector('canvas');
            if (c) { try { return c.toDataURL('image/png'); } catch (e) {} }
            const img = box.querySelector('img');
            return img ? img.src : null;
        }

        function _mqSaveImage() {
            const d = _mqDataUrl(document.getElementById('mqQr'));
            if (!d) { _mqToast('QR chưa sẵn sàng.', true); return; }
            const fn = _mqFilename(_mqCurrent.row);
            // Lưu "thông minh" (Web Share trên iOS, blob trên desktop/Android) — tránh iOS bỏ qua <a download>.
            if (typeof window._saveImageSmart === 'function') { window._saveImageSmart(d, fn, _mqCurrent.cap.name); return; }
            const a = document.createElement('a');
            a.href = d; a.download = fn; document.body.appendChild(a); a.click(); a.remove();
        }

        async function _mqCopyLink() {
            try { await navigator.clipboard.writeText(_mqCurrent.link); _mqToast('Đã sao chép link.'); }
            catch (e) { _mqToast('Không sao chép được. Link: ' + _mqCurrent.link, true); }
        }

        function _mqLabelHtml(dataUrl, cap) {
            return '<div class="qlab"><img src="' + dataUrl + '" alt="QR"><div class="qn">' + _mqEsc(cap.name) + '</div>' +
                (cap.sub ? '<div class="qs">' + _mqEsc(cap.sub) + '</div>' : '') +
                (cap.id ? '<div class="qi">' + _mqEsc(cap.id) + '</div>' : '') + '</div>';
        }
        function _mqPrintHtml(innerLabels) {
            const css = '@page{margin:10mm} body{font-family:system-ui,sans-serif;margin:0} ' +
                '.grid{display:flex;flex-wrap:wrap;gap:7mm;padding:6mm;justify-content:flex-start} ' +
                '.qlab{width:54mm;text-align:center;border:1px dashed #94a3b8;border-radius:6px;padding:4mm 3mm;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid} ' +
                '.qlab img{width:46mm;height:46mm;image-rendering:pixelated} ' +
                '.qn{font-weight:700;font-size:11pt;margin-top:2mm;word-break:break-word} ' +
                '.qs{font-size:9pt;color:#334155;margin-top:1mm} .qi{font-family:monospace;font-size:8pt;color:#2563eb;margin-top:1mm}';
            const html = '<!doctype html><html><head><meta charset="utf-8"><title>In nhãn QR</title><style>' + css +
                '</style></head><body><div class="grid">' + innerLabels + '</div>' +
                '<script>window.onload=function(){setTimeout(function(){window.print()},250)}<\/script></body></html>';
            const w = window.open('', '_blank');
            if (!w) { _mqToast('Trình duyệt chặn cửa sổ in — cho phép popup hoặc dùng “Ảnh”.', true); return; }
            w.document.open(); w.document.write(html); w.document.close();
        }

        function _mqPrintLabel() {
            const d = _mqDataUrl(document.getElementById('mqQr'));
            if (!d) { _mqToast('QR chưa sẵn sàng.', true); return; }
            _mqPrintHtml(_mqLabelHtml(d, _mqCurrent.cap));
        }

        async function _mqPrintBatch() {
            const tu = String(_mqCurrent.row[7] || '').trim();
            if (!tu) { _mqToast('Trụ/tủ này không thuộc tủ nào để in loạt.', true); return; }
            if (!Array.isArray(loadedData)) return;
            const rows = loadedData.slice(1).filter(r => String(r[7] || '').trim() === tu);
            if (!rows.length) { _mqToast('Không có trụ nào thuộc tủ ' + tu, true); return; }
            _mqToast('Đang tạo ' + rows.length + ' nhãn QR…');
            try { if (typeof _loadShareQrLib === 'function') await _loadShareQrLib(); if (typeof QRCode === 'undefined') throw 0; }
            catch (e) { _mqToast('Cần mạng để tạo QR (lần đầu).', true); return; }
            const tmp = document.createElement('div');
            tmp.style.cssText = 'position:fixed;left:-9999px;top:-9999px';
            document.body.appendChild(tmp);
            let inner = '';
            for (const r of rows) {
                const link = _mqLinkFor(r);
                if (!_mqDrawQr(tmp, _mqTextFor(r, link), link, 260)) continue;
                const d = _mqDataUrl(tmp);
                if (d) inner += _mqLabelHtml(d, _mqCaption(r));
            }
            tmp.remove();
            if (!inner) { _mqToast('Không tạo được nhãn.', true); return; }
            _mqPrintHtml(inner);
        }

        // ── Deep-link focus: ?m=<id> → zoom + mở popup đúng marker (sau khi nạp dữ liệu) ──
        function _mqFocusFromUrl(tries) {
            tries = tries || 0;
            const id = _mqParseMarker(location.search);
            if (!id) return;
            if (typeof markers === 'undefined' || !Array.isArray(markers) || !markers.length) {
                if (tries < 12) setTimeout(() => _mqFocusFromUrl(tries + 1), 400);
                return;
            }
            let item = markers.find(m => String(m.id || '') === id) || markers.find(m => String(m.name || '') === id);
            if (!item) {
                if (tries < 12) { setTimeout(() => _mqFocusFromUrl(tries + 1), 400); return; }
                _mqToast('Không tìm thấy trụ "' + id + '" trong địa bàn.', true);
                return;
            }
            try {
                if (typeof map !== 'undefined' && map) map.setView([item.lat, item.lon], 19);
                setTimeout(() => { try { item.marker.openPopup(); } catch (e) {} }, 350);
            } catch (e) {}
        }
        window._mqFocusFromUrl = _mqFocusFromUrl;
