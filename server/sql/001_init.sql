-- Lighting Survey trên Postgres — lưu đúng cấu trúc Google Sheet (book → sheet → hàng)
-- 1 book = 1 spreadsheet (file chính, file CanGiuoc, các bản sao lưu)
CREATE TABLE IF NOT EXISTS ws_books (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  live        boolean NOT NULL DEFAULT false,   -- true = đang dùng (không phải bản sao lưu)
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ws_sheets (
  book_id   text NOT NULL REFERENCES ws_books(id) ON DELETE CASCADE,
  gid       bigint NOT NULL,
  name      text NOT NULL,
  idx       int NOT NULL,
  hidden    boolean NOT NULL DEFAULT false,
  frozen    int NOT NULL DEFAULT 0,
  max_rows  int NOT NULL DEFAULT 0,
  max_cols  int NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, gid)
);
CREATE TABLE IF NOT EXISTS ws_rows (
  book_id     text NOT NULL,
  gid         bigint NOT NULL,
  r           int NOT NULL,             -- số hàng như trên Sheet (1 = tiêu đề)
  vals        jsonb NOT NULL,           -- mảng ô; ngày = {"$d": ISO}
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (book_id, gid, r),
  FOREIGN KEY (book_id, gid) REFERENCES ws_sheets(book_id, gid) ON DELETE CASCADE
);
-- Drive giả lập: thư mục sao lưu, bản sao spreadsheet, tệp
CREATE TABLE IF NOT EXISTS drive_files (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  mime        text NOT NULL,
  parents     text[] NOT NULL DEFAULT '{}',
  description text NOT NULL DEFAULT '',
  trashed     boolean NOT NULL DEFAULT false,
  sharing     text NOT NULL DEFAULT 'PRIVATE',
  owner       text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- Script Properties + danh sách trigger
CREATE TABLE IF NOT EXISTS script_kv (
  scope  text NOT NULL,     -- 'prop' | 'trigger'
  k      text NOT NULL,
  v      text NOT NULL,
  PRIMARY KEY (scope, k)
);
-- Thư đã gửi / chưa gửi được (SMTP chưa cấu hình)
CREATE TABLE IF NOT EXISTS mail_outbox (
  id         bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  recipient  text, subject text, body text, sent boolean NOT NULL DEFAULT false, error text
);

-- View tiện tra cứu: mọi trụ của các tab địa bàn (tiêu đề hàng 1 có cột "Tên trụ")
CREATE OR REPLACE VIEW tru AS
SELECT b.id AS book_id, s.name AS dia_ban, r.r AS row_order,
       r.vals->>0 AS "ID", r.vals->>1 AS "Tên trụ", r.vals->>2 AS "Lat", r.vals->>3 AS "Lon",
       r.vals->>5 AS "Người KS", r.vals->>6 AS "Loại", r.vals->>7 AS "Tủ điều khiển",
       r.vals->>12 AS "Ảnh", r.vals->>17 AS "Đường", r.vals->>18 AS "Phường/ Xã",
       r.vals AS vals, r.updated_at
FROM ws_rows r
JOIN ws_sheets s ON s.book_id = r.book_id AND s.gid = r.gid
JOIN ws_books b ON b.id = r.book_id AND b.live
WHERE r.r > 1
  AND EXISTS (SELECT 1 FROM ws_rows h WHERE h.book_id = r.book_id AND h.gid = r.gid AND h.r = 1 AND h.vals->>1 = 'Tên trụ');
