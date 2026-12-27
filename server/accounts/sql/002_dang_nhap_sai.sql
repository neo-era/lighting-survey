-- Bộ đếm chặn dò mật khẩu của app quản trị — lưu bền (khởi động lại không mất), cửa sổ 15 phút, có giới hạn kích thước
CREATE TABLE IF NOT EXISTS dang_nhap_sai (
  id    bigserial PRIMARY KEY,
  khoa  text NOT NULL CHECK (length(khoa) <= 100),   -- 'u:<tên>' | 'ip:<địa chỉ>'
  luc   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dang_nhap_sai_khoa ON dang_nhap_sai (khoa, luc);
CREATE INDEX IF NOT EXISTS dang_nhap_sai_luc ON dang_nhap_sai (luc);
