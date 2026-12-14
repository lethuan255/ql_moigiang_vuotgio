const express = require("express");
const router = express.Router();
const { requireAdminRole } = require("../middlewares/adminRoleMiddleware");
const {
    getBoMon,
    showThemNhanVien,
    showThemPhongBan,
    showThemTaiKhoan,
    themPhongBan,
    themNhanVien,
    getNhanVien,
    getListNhanVien,
    getPhongBan,
    getListPhongBan,
    getUpdateNV,
    getViewNV,
    getUpdateTK,
    getthemTaiKhoan,
    postthemTK,
    getTenNhanVien,
    getQuyenByPhongBan,
    themBoMon,
    getNamHoc,
    getBoMonList,
    suggest,
    infome,
    updateMe,
    getKyTuBD,
    getKyTuBDKhoa,
    deleteKyTuBD,
    postKyTuBD,
    updateKyTuBD,
    checkKyTuBD,
    getTienLuong,
    postTienLuong,
    updateTienLuong,
    deleteTienLuong,
    suggestPb,
    checkExistence,
    themHocPhan,
    getPhanTramMienGiam,
    postPhanTramMienGiam,
    updatePhanTramMienGiam,
    deletePhanTramMienGiam,
    checkExistence2,
    getLyDoGiamTru,
    getPhanTram,
    getChuyenKhoaSite,
    transferFacultyData,
    mergeFacultyData,
} = require("../controllers/adminController");

const {
    getaccountList,
    getnhanvienList,
    getdepartmentList,
    getMaPhongBanList,
    getUpdatePhongBan,
    getupdateBoMon,
    getchangePassword,
    updatePassword,
    postNamHoc,
    deleteNamHoc,
    updateNamHocStatus,
    getNamHocList,
    addMessage,
    updateMessage,
    updateDoneMessage,
    getMessage,
    getshowMessage,
    deleteMessage,
    getDotDoAnList,
    postDotDoAn,
    deleteDotDoAn,
    getHocPhanList,
    updateHocPhan,
    deleteHocPhan,
    getHeDaoTaoList,
    postHeDaoTao,
    getHeSoLopDongSite,
    getHeSoLopDongData,
    updateBonusTimeRow,
    createBonusTimeRow,
    deleteBonusTimeRow,
} = require("../controllers/admin");

const {
    postUpdateNV,
    postUpdatePhongBan,
    postUpdateTK,
    postUpdateBoMon,
} = require("../controllers/adminUpdate");
// router.get("/admin", (req, res) => {
//   res.render("admin");
// });

router.get("/thongTinTK", requireAdminRole, getaccountList);

router.get("/nhanVien", requireAdminRole, getnhanvienList);
router.get("/phongBan", requireAdminRole, getdepartmentList);
router.get("/themNhanVienSite", requireAdminRole, getMaPhongBanList);

// thao tác thêm
router.get("/themPhongBan", requireAdminRole, showThemPhongBan);
router.post("/themPhongBan", requireAdminRole, themPhongBan);

// router.post('/themTK', );
router.get("/themNhanVienSite", requireAdminRole, showThemNhanVien);
router.post("/themNhanVien", requireAdminRole, themNhanVien);

// hiển thị danh sách
router.get("/nhanVien", requireAdminRole, getNhanVien);
router.get("/api/nhanvien", getListNhanVien);

router.get("/phongBan", requireAdminRole, getPhongBan);
router.get("/api/phongban", requireAdminRole, getListPhongBan);

//Nhân viên
router.get("/updateNV/:id", requireAdminRole, getUpdateNV);
router.post("/updateNV/:id", requireAdminRole, postUpdateNV);
router.get("/viewNV/:id", requireAdminRole, getViewNV);

//Phòng ban
router.get("/updatePhongBan/:MaPhongBan", requireAdminRole, getUpdatePhongBan);
router.post("/updatePhongBan/:MaPhongBan", requireAdminRole, postUpdatePhongBan);
//Tài khoản
router.get("/updateTK/:TenDangNhap", requireAdminRole, getUpdateTK);
router.post("/updateTK/:TenDangNhap", requireAdminRole, postUpdateTK);
router.get("/themTK", requireAdminRole, getthemTaiKhoan);
router.post("/themTK", requireAdminRole, postthemTK);
router.get("/getTenNhanVien", requireAdminRole, getTenNhanVien);
router.get("/getQuyenByPhongBan", requireAdminRole, getQuyenByPhongBan);

//Bộ môn
router.get("/boMon", requireAdminRole, getBoMon);
router.get("/getPhongBan", getPhongBan);
router.get("/themBoMon", requireAdminRole, (req, res) => {
    res.render("themBoMon");
});
router.post("/themBoMon", requireAdminRole, themBoMon);
router.get("/updateBoMon/:id_BoMon", requireAdminRole, getupdateBoMon);
router.post("/updateBoMon/:id_BoMon", requireAdminRole, postUpdateBoMon);

//Đổi mật khẩu
router.get("/changePassword", getchangePassword);
router.post("/changePassword", updatePassword);

//Năm học
router.get("/namHoc", requireAdminRole, getNamHocList);
router.post("/namHoc", requireAdminRole, postNamHoc);
router.delete("/namHoc/:NamHoc", requireAdminRole, deleteNamHoc);
router.put("/namHoc/:NamHoc/status", requireAdminRole, updateNamHocStatus);

//lấy dữ liệu hiển thị vào thẻ select
router.get("/getNamHoc", getNamHoc);

router.get("/getMaBoMon/:maPhongBan", getBoMonList);

router.get("/suggest/:query", suggest);
router.get("/suggestPb/:MaPhongBan/:query", suggestPb);

//Nhân viên tự sửa thông tin
router.get("/infome/:id_User", infome);
router.post("/infome/:id_User", updateMe);

//Ký tự bắt đầu hệ đào tạo
router.get("/kytubatdau", requireAdminRole, getKyTuBD);
router.post("/kytubatdau", requireAdminRole, postKyTuBD);
router.delete("/kytubatdau/:lop_vi_du", requireAdminRole, deleteKyTuBD);
router.put("/kytubatdau/:lop_vi_du", requireAdminRole, updateKyTuBD);
router.post("/kytubatdau/check", requireAdminRole, checkKyTuBD);

// Ký tự bắt đầu khoa
router.get("/api/v1/admin/kytu-bat-dau-khoa", requireAdminRole, getKyTuBDKhoa);

// Hệ số lớp đông
router.get("/api/v1/admin/he-so-lop-dong", requireAdminRole, getHeSoLopDongSite);
router.get("/api/v1/admin/he-so-lop-dong-data", requireAdminRole, getHeSoLopDongData);

//Tiền lương
router.get("/tienluong", requireAdminRole, getTienLuong);
router.post("/tienluong", requireAdminRole, postTienLuong);
router.delete("/tienluong/:STT", requireAdminRole, deleteTienLuong);
router.put("/tienluong/:STT", requireAdminRole, updateTienLuong);
router.post("/checkExistence", requireAdminRole, checkExistence);

//Thêm thông báo
router.get("/changeMessage/:MaPhongBan", (req, res) =>
    res.render("changeMessage"),
);
router.get("/getMessage", getMessage);
router.post("/changeMessage/:MaPhongBan", addMessage);
router.post("/updateMessage", updateMessage);
router.get("/getMessage/:MaPhongBan", getshowMessage);
router.post("/deleteMessage", deleteMessage);

// Đợt đồ án
router.get("/dotDoAn", requireAdminRole, getDotDoAnList);
router.post("/dotDoAn", requireAdminRole, postDotDoAn);
router.delete("/dotDoAn/:dotdoan", requireAdminRole, deleteDotDoAn);

// Route cho thêm học phần
router.get("/hocphan", requireAdminRole, getHocPhanList);
router.put("/hocphan/:MaHocPhan", requireAdminRole, updateHocPhan);
router.delete("/hocphan/:MaHocPhan", requireAdminRole, deleteHocPhan);

// Hệ đào tạo
router.get("/heDaoTao", requireAdminRole, getHeDaoTaoList);
router.post("/heDaoTao", requireAdminRole, postHeDaoTao);

router.get("/themHocPhan", requireAdminRole, (req, res) => {
    res.render("themHocPhan");
});
router.post("/themHocPhan", requireAdminRole, themHocPhan);
router.get("/phantrammiengiam", requireAdminRole, getPhanTramMienGiam);
router.post("/lyDoGiamTru", requireAdminRole, postPhanTramMienGiam);
router.post("/updatePhanTramMienGiam/:Id", requireAdminRole, updatePhanTramMienGiam);
router.delete("/deletePhanTramMienGiam/:Id", requireAdminRole, deletePhanTramMienGiam);
router.post("/checkExistence2", requireAdminRole, checkExistence2);
router.get("/getmiengiam", getLyDoGiamTru);
router.get("/getphantram/:LyDo", getPhanTram);

// Chuyển khoa
router.get("/api/admin/getChuyenKhoaSite", requireAdminRole, getChuyenKhoaSite);

// Cập nhật data chuyển khoa
router.post("/api/admin/department/transfer-faculty-data", requireAdminRole, transferFacultyData);

// Cập nhật data gộp khoa
router.post("/api/admin/department/merge-faculty-data", requireAdminRole, mergeFacultyData);

// Cập nhật hệ số ngoài giờ
router.put("/api/v1/admin/bonus-time-row", requireAdminRole, updateBonusTimeRow);

router.post("/api/v1/admin/bonus-time-row", requireAdminRole, createBonusTimeRow);

router.delete("/api/v1/admin/bonus-time-row/:id", requireAdminRole, deleteBonusTimeRow);

module.exports = router;
