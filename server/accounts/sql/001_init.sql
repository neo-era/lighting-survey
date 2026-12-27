-- CSDL tài khoản dùng chung các app LAVIPCO (lvp_accounts) — 1 nguồn duy nhất cho người dùng.
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS ung_dung (
  ma      text PRIMARY KEY,                -- khaosat, taikhoan, …
  ten     text NOT NULL,
  ghi_chu text NOT NULL DEFAULT ''
);
INSERT INTO ung_dung(ma, ten) VALUES ('khaosat', 'Khảo sát chiếu sáng (khaosat.lavipco.com)'),
  ('taikhoan', 'Quản trị tài khoản (taikhoan.lavipco.com)') ON CONFLICT (ma) DO NOTHING;

CREATE TABLE IF NOT EXISTS nguoi_dung (
  id              uuid PRIMARY KEY,
  ten_dang_nhap   citext NOT NULL UNIQUE CHECK (ten_dang_nhap ~ '^[A-Za-z0-9._-]{2,40}$'),
  ho_ten          text NOT NULL DEFAULT '',
  email           text NOT NULL DEFAULT '' CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  so_dien_thoai   text NOT NULL DEFAULT '' CHECK (so_dien_thoai ~ '^[0-9 +().-]{0,20}$'),
  don_vi          text NOT NULL DEFAULT '',
  chuc_vu         text NOT NULL DEFAULT '',
  trang_thai      text NOT NULL DEFAULT 'hoat_dong' CHECK (trang_thai IN ('hoat_dong', 'khoa')),
  het_han         date,
  buoc_doi_mk     boolean NOT NULL DEFAULT true,
  mat_khau_bam    text NOT NULL,              -- pbkdf2sha256$<lặp>$<salt>$<băm base64> (định dạng Apps Script khaosat)
  thuat_toan      text NOT NULL DEFAULT 'pbkdf2sha256' CHECK (thuat_toan IN ('pbkdf2sha256')),
  phien_ban       int  NOT NULL DEFAULT 1,    -- tăng → mọi phiên đăng nhập cũ hết hiệu lực (cột "Phiên" của khaosat)
  tao_luc         timestamptz NOT NULL DEFAULT now(),
  tao_boi         text NOT NULL DEFAULT '',
  sua_luc         timestamptz NOT NULL DEFAULT now(),
  sua_boi         text NOT NULL DEFAULT '',
  dang_nhap_cuoi  timestamptz,
  ghi_chu         text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS nguoi_dung_ho_ten ON nguoi_dung (lower(ho_ten));
CREATE INDEX IF NOT EXISTS nguoi_dung_trang_thai ON nguoi_dung (trang_thai);

CREATE TABLE IF NOT EXISTS quyen_ung_dung (
  nguoi_dung_id uuid NOT NULL REFERENCES nguoi_dung(id) ON DELETE CASCADE,
  ung_dung      text NOT NULL REFERENCES ung_dung(ma),
  vai_tro       text NOT NULL,               -- khaosat: mã vai trò (admin, user, …); taikhoan: quan_tri
  nhom          text NOT NULL DEFAULT '',    -- khaosat: mã nhóm, cách nhau dấu phẩy
  vung          text NOT NULL DEFAULT '',    -- khaosat: địa bàn (tên tab) cách nhau dấu phẩy; '*' = tất cả
  tao_luc       timestamptz NOT NULL DEFAULT now(),
  sua_luc       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (nguoi_dung_id, ung_dung),
  CHECK (ung_dung <> 'taikhoan' OR vai_tro = 'quan_tri')
);
CREATE INDEX IF NOT EXISTS quyen_ung_dung_app ON quyen_ung_dung (ung_dung, vai_tro);

CREATE TABLE IF NOT EXISTS nhat_ky (
  id          bigserial PRIMARY KEY,
  luc         timestamptz NOT NULL DEFAULT now(),
  ai          text NOT NULL,                 -- người làm (tên đăng nhập) / "khaosat" / "hệ thống"
  viec        text NOT NULL,                 -- tao | sua | khoa | mo_khoa | dat_lai_mk | xoa | gan_quyen | bo_quyen | dang_nhap | dang_nhap_sai …
  doi_tuong   text NOT NULL DEFAULT '',      -- tên đăng nhập bị tác động
  chi_tiet    jsonb NOT NULL DEFAULT '{}'::jsonb,   -- KHÔNG BAO GIỜ chứa mật khẩu/băm
  ip          text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS nhat_ky_luc ON nhat_ky (luc DESC);
CREATE INDEX IF NOT EXISTS nhat_ky_doi_tuong ON nhat_ky (doi_tuong);

-- Phiên đăng nhập app quản trị (lưu băm token, không lưu token)
CREATE TABLE IF NOT EXISTS phien_quan_tri (
  token_bam     text PRIMARY KEY,
  nguoi_dung_id uuid NOT NULL REFERENCES nguoi_dung(id) ON DELETE CASCADE,
  csrf          text NOT NULL,
  tao_luc       timestamptz NOT NULL DEFAULT now(),
  het_han       timestamptz NOT NULL,
  ip            text NOT NULL DEFAULT ''
);

-- Số phiên bản dữ liệu: mọi thay đổi người dùng/quyền tăng số này → ls-api nạp lại danh sách tài khoản
CREATE TABLE IF NOT EXISTS phien_ban_du_lieu (k text PRIMARY KEY, v bigint NOT NULL);
INSERT INTO phien_ban_du_lieu VALUES ('nguoi_dung', 1) ON CONFLICT DO NOTHING;
