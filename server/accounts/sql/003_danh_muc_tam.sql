-- Bản danh mục khaosat (vai trò/nhóm/địa bàn) tốt gần nhất — app quản trị dùng khi ls-api đang bận (job nhập Sheet chạy tuần tự)
CREATE TABLE IF NOT EXISTS danh_muc_tam (
  k    text PRIMARY KEY,
  v    jsonb NOT NULL,
  luc  timestamptz NOT NULL DEFAULT now()
);
