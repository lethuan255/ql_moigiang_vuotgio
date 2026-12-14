const express = require("express");
// import multer from "multer";
const multer = require("multer");
const path = require("path");
// import path from "path";
var appRoot = require("app-root-path");
const router = express.Router();
const fs = require("fs");

const {
  resolveGvmFolder,
  resolveSafeFileName,
  hasAllowedExtension,
  getAllowedGvmExtensions,
} = require("../utils/pathSecurity");

const {
  getUpdateGvm,
  getViewGvm,
  postUpdateGvm,
} = require("../controllers/updateGvmController");

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    let userFolderPath;
    try {
      userFolderPath = resolveGvmFolder(
        appRoot.path,
        req.body.maPhongBan,
        req.body.monGiangDayChinh,
        req.body.HoTen
      );
    } catch (err) {
      return cb(new Error("Đường dẫn thư mục không hợp lệ!"), null);
    }

    // Kiểm tra và tạo thư mục nếu chưa tồn tại
    if (!fs.existsSync(userFolderPath)) {
      try {
        fs.mkdirSync(userFolderPath, { recursive: true });
      } catch (err) {
        console.error("Lỗi khi tạo thư mục:", err);
        return cb(err); // Báo lỗi nếu không thể tạo thư mục
      }
    }

    cb(null, userFolderPath); // Trả về đường dẫn lưu file
  },
  filename: function (req, file, cb) {
    let userFolderPath;
    try {
      userFolderPath = resolveGvmFolder(
        appRoot.path,
        req.body.maPhongBan,
        req.body.monGiangDayChinh,
        req.body.HoTen
      );
    } catch (err) {
      return cb(new Error("Thông tin tên/khoa/bộ môn không hợp lệ!"), null);
    }

    const HoTen = String(req.body.HoTen || "unknown-user").trim();
    const Khoa = String(req.body.maPhongBan || "unknown-dept").trim();

    let fieldName = file.fieldname; // Tên trường để phân loại file
    const fileExtension = path.extname(file.originalname).toLowerCase(); // Lấy phần mở rộng của file

    if (fieldName === "fileBoSung") {
      fieldName = `${Khoa}_${HoTen}`;
    }

    if (fieldName === "FileLyLich") {
      fieldName = `${Khoa}_Lý lịch_${HoTen}`;
    }

    const fileName = `${fieldName}${fileExtension}`; // Tạo tên file mới
    try {
      resolveSafeFileName(userFolderPath, fileName);
    } catch (err) {
      return cb(new Error("Tên file tải lên không hợp lệ!"), null);
    }

    try {
      // Lấy danh sách file trong thư mục
      const files = fs.readdirSync(userFolderPath);

      // Tìm file có cùng tên (bỏ qua phần mở rộng)
      const baseFileName = path.parse(fileName).name;
      files.forEach((existingFile) => {
        if (path.parse(existingFile).name === baseFileName) {
          const existingFilePath = path.join(userFolderPath, existingFile);
          fs.unlinkSync(existingFilePath); // Xóa file cũ
        }
      });
    } catch (error) {
      console.error("Lỗi khi xử lý file cũ:", error);
    }

    cb(null, fileName); // Đặt tên file mới
  },
});

const imageFilter = function (req, file, cb) {
  if (!file) return cb(null, false);
  const allowedExtensions = getAllowedGvmExtensions();
  if (!hasAllowedExtension(file.originalname, allowedExtensions)) {
    return cb(new Error("Chỉ cho phép các định dạng file hợp lệ!"), false);
  }

  cb(null, true);
};

let upload = multer({
  storage: storage,
  fileFilter: imageFilter,
  limits: { fileSize: 20 * 1024 * 1024 },
});

router.get("/updateGvm/:id", getUpdateGvm);
router.get("/viewGvm/:id", getViewGvm);

router.post(
  "/updateGvm/:id",
  upload.fields([
    { name: "truocCCCD", maxCount: 1 },
    { name: "sauCCCD", maxCount: 1 },
    { name: "bangTotNghiep", maxCount: 1 },
    { name: "FileLyLich", maxCount: 1 }, // Thêm dòng này để upload file PDF
    { name: "fileBoSung", maxCount: 1 },
    { name: "QrCode", maxCount: 1 },
  ]),
  postUpdateGvm
);

module.exports = router;
