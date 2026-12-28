-- Tự lấy lại mật khẩu qua email: mã đặt lại (chỉ lưu băm, 30 phút, dùng 1 lần, gắn phien_ban) + đếm yêu cầu (giới hạn tần suất).
CREATE TABLE IF NOT EXISTS ma_dat_lai_mk (
  ma_bam        text PRIMARY KEY,                 -- sha256(mã) — KHÔNG lưu mã
  nguoi_dung_id uuid NOT NULL REFERENCES nguoi_dung(id) ON DELETE CASCADE,
  phien_ban     int  NOT NULL,                    -- đổi MK / khoá / đặt lại → phien_ban tăng → mã cũ vô hiệu
  tao_luc       timestamptz NOT NULL DEFAULT now(),
  het_han       timestamptz NOT NULL,
  ip            text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ma_dat_lai_mk_nd ON ma_dat_lai_mk (nguoi_dung_id);
CREATE INDEX IF NOT EXISTS ma_dat_lai_mk_hh ON ma_dat_lai_mk (het_han);
CREATE TABLE IF NOT EXISTS quen_mk_dem (
  id    bigserial PRIMARY KEY,
  khoa  text NOT NULL CHECK (length(khoa) <= 100),   -- 'u:<id người dùng>' | 'ip:<địa chỉ>' | 'mi:<ip>' (mã sai)
  luc   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quen_mk_dem_khoa ON quen_mk_dem (khoa, luc);
CREATE INDEX IF NOT EXISTS quen_mk_dem_luc ON quen_mk_dem (luc);
