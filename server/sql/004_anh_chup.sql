-- Ảnh chụp dòng Sheet lần nhập/chấp nhận gần nhất (theo bang + ID; ID trùng: "ID#2"…).
-- Job sheet-import chỉ báo xung đột khi CHÍNH Sheet đổi so với ảnh chụp; ID đã biết mà máy chủ không còn
-- (đã xoá / đổi ID ở bản mới) thì KHÔNG thêm lại.
CREATE TABLE IF NOT EXISTS sheet_anh_chup (
  bang  text NOT NULL,
  id    text NOT NULL,
  dong  jsonb NOT NULL,          -- dòng Sheet (chuỗi hiển thị) lúc nhập / lúc anh chấp nhận
  luc   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bang, id)
);
ALTER TABLE sheet_xung_dot ADD COLUMN IF NOT EXISTS dong_sheet_cu jsonb;       -- ảnh chụp Sheet trước khi đổi
ALTER TABLE sheet_xung_dot ADD COLUMN IF NOT EXISTS may_chu_da_sua boolean NOT NULL DEFAULT false;
ALTER TABLE sheet_xung_dot ADD COLUMN IF NOT EXISTS ly_do text;                -- sheet_doi | khong_id | da_xoa_tren_may_chu
