-- Danh mục app dùng chung tài khoản (taikhoan cấp tài khoản cho mọi app) + đăng nhập chung.
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS dia_chi        text    NOT NULL DEFAULT '';          -- https://<app>.lavipco.com
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS trang_thai     text    NOT NULL DEFAULT 'bat';       -- bat | tat | chua_noi
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS vai_tro        jsonb   NOT NULL DEFAULT '[]'::jsonb; -- [{ma, ten, quan_tri}]
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS dung_nhom      boolean NOT NULL DEFAULT false;
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS dung_vung      boolean NOT NULL DEFAULT false;
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS nguon_danh_muc text    NOT NULL DEFAULT 'tinh';      -- tinh (nhập ở đây) | ls-api (khaosat)
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS nhom           jsonb   NOT NULL DEFAULT '[]'::jsonb; -- [{ma, ten}]
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS vung           jsonb   NOT NULL DEFAULT '[]'::jsonb; -- ["Quan1", …]
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS quay_ve        jsonb   NOT NULL DEFAULT '[]'::jsonb; -- tiền tố URL được phép quay về sau đăng nhập chung
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS sua_luc        timestamptz NOT NULL DEFAULT now();
ALTER TABLE ung_dung ADD COLUMN IF NOT EXISTS sua_boi        text    NOT NULL DEFAULT '';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ung_dung_trang_thai_chk') THEN
    ALTER TABLE ung_dung ADD CONSTRAINT ung_dung_trang_thai_chk CHECK (trang_thai IN ('bat', 'tat', 'chua_noi'));
    ALTER TABLE ung_dung ADD CONSTRAINT ung_dung_nguon_chk CHECK (nguon_danh_muc IN ('tinh', 'ls-api'));
    ALTER TABLE ung_dung ADD CONSTRAINT ung_dung_ma_chk CHECK (ma ~ '^[a-z][a-z0-9_]{1,30}$');
  END IF;
END $$;

UPDATE ung_dung SET ten = 'Khảo sát chiếu sáng', dia_chi = 'https://khaosat.lavipco.com', nguon_danh_muc = 'ls-api', dung_nhom = true, dung_vung = true,
  quay_ve = '["https://khaosat.lavipco.com/"]'::jsonb WHERE ma = 'khaosat' AND dia_chi = '';
UPDATE ung_dung SET ten = 'Quản trị tài khoản', dia_chi = 'https://taikhoan.lavipco.com',
  vai_tro = '[{"ma":"quan_tri","ten":"Quản trị tài khoản","quan_tri":true}]'::jsonb WHERE ma = 'taikhoan' AND dia_chi = '';
INSERT INTO ung_dung(ma, ten, dia_chi, trang_thai, vai_tro, quay_ve, ghi_chu) VALUES
  ('kehoach', 'Khảo sát chiếu sáng SAPULICO (kế hoạch)', 'https://kehoach.lavipco.com', 'chua_noi',
   '[{"ma":"admin","ten":"Quản trị","quan_tri":true},{"ma":"user","ten":"Người dùng","quan_tri":false}]'::jsonb,
   '["https://kehoach.lavipco.com/"]'::jsonb, 'Đăng ký sẵn — app chưa nối vào taikhoan; vai trò cần đối chiếu với app khi nối'),
  ('chamcong', 'Chấm công CSCC', 'https://chamcong.lavipco.com', 'chua_noi',
   '[{"ma":"Admin","ten":"Quản trị","quan_tri":true},{"ma":"BGD","ten":"Ban giám đốc","quan_tri":false},{"ma":"HR","ten":"Nhân sự","quan_tri":false},{"ma":"TruongDonVi","ten":"Trưởng đơn vị","quan_tri":false},{"ma":"ToTruong","ten":"Tổ trưởng","quan_tri":false},{"ma":"NhanVien","ten":"Nhân viên","quan_tri":false}]'::jsonb,
   '["https://chamcong.lavipco.com/"]'::jsonb, 'Đăng ký sẵn — app chưa triển khai')
ON CONFLICT (ma) DO NOTHING;

-- Mã một lần của trang đăng nhập chung: app đổi lấy token qua API nội bộ (≤ 2 phút, dùng 1 lần)
CREATE TABLE IF NOT EXISTS ma_mot_lan (
  ma_bam        text PRIMARY KEY,
  ung_dung      text NOT NULL REFERENCES ung_dung(ma) ON DELETE CASCADE,
  nguoi_dung_id uuid NOT NULL REFERENCES nguoi_dung(id) ON DELETE CASCADE,
  quay_ve       text NOT NULL,
  het_han       timestamptz NOT NULL,
  ip            text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ma_mot_lan_het_han ON ma_mot_lan (het_han);
