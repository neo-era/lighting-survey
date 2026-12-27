-- Cột định dạng văn bản (@) của từng tab + nhật ký thay đổi hàng (phục vụ quay lui về Google Sheet)
ALTER TABLE ws_sheets ADD COLUMN IF NOT EXISTS text_cols int[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS ws_changes (
  id       bigserial PRIMARY KEY,
  at       timestamptz NOT NULL DEFAULT now(),
  book_id  text NOT NULL,
  sheet    text NOT NULL,
  op       text NOT NULL,          -- 'set' (thêm/sửa) | 'del' (xoá hàng)
  r        int,
  vals     jsonb                   -- nội dung hàng sau khi sửa / trước khi xoá
);
CREATE INDEX IF NOT EXISTS ws_changes_at ON ws_changes(at);
