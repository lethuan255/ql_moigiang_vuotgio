-- ============================================================
-- Migration: NCKH V3 - Thêm cột thuoc_de_tai
-- Mô tả: Thêm cột thuoc_de_tai để lưu mã đề tài mà bài báo khoa học thuộc về
-- Bảng ảnh hưởng: nckh_chung
-- ============================================================

ALTER TABLE nckh_chung
  ADD COLUMN thuoc_de_tai VARCHAR(255) NULL COMMENT 'Bài báo thuộc đề tài có mã đề tài';

-- Kiểm tra lại sau khi thêm:
-- DESCRIBE nckh_chung;
