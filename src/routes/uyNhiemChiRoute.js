const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const { resolveSafeFileName, hasAllowedExtension } = require('../utils/pathSecurity');
const { taiUyNhiemChiController, suaMauUyNhiemController } = require('../controllers/uyNhiemChiController');

const TEMPLATES_DIR = path.resolve(__dirname, '../templates/uy-nhiem-chi/');
const ALLOWED_UNC_EXTENSIONS = new Set(['.xlsx', '.xls']);

// Cấu hình multer cho upload file
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, TEMPLATES_DIR);
  },
  filename: function (req, file, cb) {
    try {
      if (!hasAllowedExtension(file.originalname, ALLOWED_UNC_EXTENSIONS)) {
        return cb(new Error('Tên file mẫu Excel không hợp lệ'));
      }
      resolveSafeFileName(TEMPLATES_DIR, file.originalname);
      cb(null, path.basename(file.originalname));
    } catch (err) {
      cb(new Error('Tên file mẫu không hợp lệ'));
    }
  }
});

const fileFilter = (req, file, cb) => {
  // Chỉ chấp nhận file Excel
  if (hasAllowedExtension(file.originalname, ALLOWED_UNC_EXTENSIONS)) {
    cb(null, true);
  } else {
    cb(new Error('Chỉ chấp nhận file Excel (.xlsx, .xls)'), false);
  }
};

const upload = multer({ 
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024 // Giới hạn 10MB
  }
});

// Multer cho import file (sử dụng memoryStorage để đọc từ buffer)
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024 // Giới hạn 10MB
  }
});

// Routes cho Tải ủy nhiệm chi (UNC hệ thống - UNC mời giảng)
router.get('/tai-uy-nhiem-chi', taiUyNhiemChiController.getTaiUyNhiemChiPage);
router.post('/api/download', taiUyNhiemChiController.downloadUyNhiemChi);
router.post('/api/preview', taiUyNhiemChiController.previewUyNhiemChi);
router.post('/api/setup', taiUyNhiemChiController.setupUyNhiemChi);
router.get('/api/load-options', taiUyNhiemChiController.loadOptions);

// Routes cho UNC ĐATN (hệ thống)
router.get('/unc-datn', taiUyNhiemChiController.getUNCDoAnPage);

// Routes cho UNC ngoài
router.get('/unc-ngoai/nhap-du-lieu/import-file', taiUyNhiemChiController.getUNCNgoaiImportFilePage);
router.get('/unc-ngoai/nhap-du-lieu/giao-dien', taiUyNhiemChiController.getUNCNgoaiGiaoDienPage);
router.get('/unc-ngoai/xem-du-lieu', taiUyNhiemChiController.getUNCNgoaiXemDuLieuPage);

// API cho UNC ngoài - Xem dữ liệu
router.get('/unc-ngoai/xem-du-lieu/api/get-uncngoai-info', taiUyNhiemChiController.getUNCNgoaiInfo);
router.get('/unc-ngoai/xem-du-lieu/api/get-latest-sotien', taiUyNhiemChiController.getLatestSotien);
router.post('/unc-ngoai/xem-du-lieu/api/convert-to-words', taiUyNhiemChiController.convertToWords);
router.post('/unc-ngoai/xem-du-lieu/api/save', taiUyNhiemChiController.saveUNCNgoaiDetail);
router.get('/unc-ngoai/xem-du-lieu/api/get-detail-list', taiUyNhiemChiController.getUNCNgoaiDetailList);
router.get('/unc-ngoai/xem-du-lieu/api/get-detail-list-full', taiUyNhiemChiController.getUNCNgoaiDetailListFull);
router.post('/unc-ngoai/xem-du-lieu/api/update-detail', taiUyNhiemChiController.updateUNCNgoaiDetail);
router.post('/unc-ngoai/xem-du-lieu/api/delete-selected', taiUyNhiemChiController.deleteSelectedUNCNgoaiDetail);
router.post('/unc-ngoai/xem-du-lieu/api/export-excel-selected', taiUyNhiemChiController.exportSelectedUNCNgoaiDetailExcel);
router.post('/unc-ngoai/nhap-du-lieu/giao-dien/api/create', taiUyNhiemChiController.createUNCNgoaiRecord);
router.get('/unc-ngoai/nhap-du-lieu/giao-dien/api/list', taiUyNhiemChiController.getUNCNgoaiList);
router.post('/unc-ngoai/nhap-du-lieu/giao-dien/api/update', taiUyNhiemChiController.updateUNCNgoaiRecord);
router.post('/unc-ngoai/nhap-du-lieu/giao-dien/api/delete', taiUyNhiemChiController.deleteUNCNgoaiRecord);

// API cho UNC ngoài - Import file
router.post('/unc-ngoai/nhap-du-lieu/import-file/api/import', (req, res, next) => {
  uploadMemory.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'File quá lớn. Kích thước tối đa là 10MB.'
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Lỗi upload file: ' + err.message
      });
    } else if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, taiUyNhiemChiController.importUNCNgoaiExcel);
router.post('/unc-ngoai/nhap-du-lieu/import-file/api/save-all', taiUyNhiemChiController.saveAllImportedUNCNgoai);
router.post('/unc-ngoai/nhap-du-lieu/import-file/api/export', taiUyNhiemChiController.exportUNCNgoaiExcel);
router.get('/unc-ngoai/nhap-du-lieu/import-file/api/export-from-db', taiUyNhiemChiController.exportUNCNgoaiExcelFromDB);

// Routes cho Sửa mẫu ủy nhiệm (Mẫu đóng HP)
router.get('/sua-mau-uy-nhiem', suaMauUyNhiemController.getSuaMauUyNhiemPage);
router.get('/api/download-mau-uy-nhiem/:fileName?', suaMauUyNhiemController.downloadMauUyNhiem);

// Route trang Mẫu mật mã
router.get('/mau-mat-ma', suaMauUyNhiemController.getMauMatMaPage);
router.get('/api/download-mau-uy-nhiem-mat-ma/:fileName?', suaMauUyNhiemController.downloadMauMatMa);

// Route upload với xử lý lỗi multer (Mẫu đóng HP)
router.post('/api/upload-mau-uy-nhiem', (req, res, next) => {
  upload.single('template')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'File quá lớn. Kích thước tối đa là 10MB.'
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Lỗi upload file: ' + err.message
      });
    } else if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, suaMauUyNhiemController.uploadMauUyNhiem);

// Route upload với xử lý lỗi multer (Mẫu mật mã)
router.post('/api/upload-mau-uy-nhiem-mat-ma', (req, res, next) => {
  upload.single('template')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'File quá lớn. Kích thước tối đa là 10MB.'
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Lỗi upload file: ' + err.message
      });
    } else if (err) {
      return res.status(400).json({
        success: false,
        message: err.message
      });
    }
    next();
  });
}, suaMauUyNhiemController.uploadMauMatMa);

module.exports = router;
