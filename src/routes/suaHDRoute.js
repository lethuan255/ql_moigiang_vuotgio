const express = require("express");
const os = require("os");
const router = express.Router();
const suaHDController = require("../controllers/suaHDController");
const multer = require('multer');
const { requireDaoTaoOrAdmin } = require("../middlewares/adminRoleMiddleware");
const { hasAllowedExtension } = require("../utils/pathSecurity");

const ALLOWED_TEMPLATE_EXTENSIONS = new Set([".docx"]);

// Trang sửa mẫu hợp đồng (chỉ Phòng Đào Tạo hoặc ADMIN)
router.get("/suaHD", requireDaoTaoOrAdmin, (req, res) => {
  res.render("suaHD", { content: null }); // Pass content as null or any default value
});

// Lưu tạm file tải lên trong thư mục temp hệ thống và chỉ chấp nhận .docx
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file && hasAllowedExtension(file.originalname, ALLOWED_TEMPLATE_EXTENSIONS)) {
      return cb(null, true);
    }
    return cb(new Error("Chỉ cho phép tải lên file hợp đồng mẫu .docx!"), false);
  },
});

// Cấu hình các route
router.get('/download/:fileName', requireDaoTaoOrAdmin, suaHDController.downloadFile); // Route tải tệp
router.post('/upload', requireDaoTaoOrAdmin, (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).send(err.message || 'Lỗi tải tệp lên!');
    }
    next();
  });
}, suaHDController.uploadFile); // Route upload và ghi đè tệp

module.exports = router;