// middlewares/uploadFileMiddleware.js
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const appRoot = require("app-root-path");
const {
  resolveGvmFolder,
  resolveSafeFileName,
  hasAllowedExtension,
  getAllowedGvmExtensions,
} = require("../utils/pathSecurity");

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

    if (!fs.existsSync(userFolderPath)) {
      try {
        fs.mkdirSync(userFolderPath, { recursive: true });
      } catch (err) {
        console.error("Lỗi khi tạo thư mục:", err);
        return cb(err);
      }
    }

    cb(null, userFolderPath);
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

    let fieldName = file.fieldname;
    const fileExtension = path.extname(file.originalname).toLowerCase();

    if (fieldName === "fileBoSung") {
      fieldName = `${Khoa}_${HoTen}`;
    }

    if (fieldName === "FileLyLich") {
      fieldName = `${Khoa}_Lý lịch_${HoTen}`;
    }

    const fileName = `${fieldName}${fileExtension}`;
    try {
      resolveSafeFileName(userFolderPath, fileName);
    } catch (err) {
      return cb(new Error("Tên file tải lên không hợp lệ!"), null);
    }

    try {
      const files = fs.readdirSync(userFolderPath);
      const baseFileName = path.parse(fileName).name;

      files.forEach((existingFile) => {
        if (path.parse(existingFile).name === baseFileName) {
          fs.unlinkSync(path.join(userFolderPath, existingFile));
        }
      });
    } catch (error) {
      console.error("Lỗi khi xử lý file cũ:", error);
    }

    cb(null, fileName);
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

const upload = multer({
  storage: storage,
  fileFilter: imageFilter,
  limits: { fileSize: 20 * 1024 * 1024 },
});

const uploadFileMiddleware = upload.fields([
  { name: "truocCCCD", maxCount: 1 },
  { name: "sauCCCD", maxCount: 1 },
  { name: "bangTotNghiep", maxCount: 1 },
  { name: "FileLyLich", maxCount: 1 },
  { name: "fileBoSung", maxCount: 1 },
  { name: "QrCode", maxCount: 1 },
]);

module.exports = uploadFileMiddleware;
