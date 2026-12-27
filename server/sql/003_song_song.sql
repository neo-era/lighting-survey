-- Chạy SONG SONG với bản cũ (Sheet + Apps Script): mỗi dòng biết nguồn + giờ nhập; xung đột chờ anh xem.
ALTER TABLE ws_rows ADD COLUMN IF NOT EXISTS nguon text NOT NULL DEFAULT 'app';      -- 'sheet' (nhập từ bản cũ) | 'app' (ghi ở bản mới)
ALTER TABLE ws_rows ADD COLUMN IF NOT EXISTS nhap_luc timestamptz;                   -- lúc job sheet-import nhập dòng
ALTER TABLE ws_rows ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
-- Khoá ID của dòng = cột A khi tiêu đề cột A là "ID" (khớp cột ID của Sheet). Không có cột ID → NULL (liệt kê trong sổ).
ALTER TABLE ws_rows ADD COLUMN IF NOT EXISTS id_dong text GENERATED ALWAYS AS (nullif(btrim(vals->>0), '')) STORED;
CREATE INDEX IF NOT EXISTS ws_rows_id_dong ON ws_rows (book_id, gid, id_dong);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ws_rows_nguon_chk') THEN
    ALTER TABLE ws_rows ADD CONSTRAINT ws_rows_nguon_chk CHECK (nguon IN ('sheet', 'app'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS sheet_xung_dot (
  stt          bigserial PRIMARY KEY,
  bang         text NOT NULL,                 -- tên tab (tab của file khác: "<tên file>/<tab>")
  id           text NOT NULL,                 -- ID dòng; dòng không ID: "(trống)#<băm nội dung>"
  luc          timestamptz NOT NULL DEFAULT now(),
  dong_sheet   jsonb NOT NULL,                -- dòng trên Sheet (chuỗi hiển thị)
  dong_may_chu jsonb,                         -- dòng trên máy chủ lúc phát hiện (chuỗi hiển thị); NULL = dòng không ID
  tieu_de      jsonb,                         -- tiêu đề cột
  trang_thai   text NOT NULL DEFAULT 'cho',   -- cho | lay_sheet | giu_may_chu
  xu_ly_boi    text, xu_ly_luc timestamptz,
  UNIQUE (bang, id)
);

-- Tra cứu: dòng dữ liệu kèm nguồn
CREATE OR REPLACE VIEW dong_du_lieu AS
SELECT b.id AS book_id, s.name AS bang, r.r AS row_order, r.id_dong AS "ID", r.nguon, r.nhap_luc, r.created_at, r.updated_at, r.vals
FROM ws_rows r JOIN ws_sheets s ON s.book_id = r.book_id AND s.gid = r.gid JOIN ws_books b ON b.id = r.book_id AND b.live
WHERE r.r > 1;
