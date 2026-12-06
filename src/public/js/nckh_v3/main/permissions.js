window.NCKH_V3 = window.NCKH_V3 || {};

(function () {
  function getPermissionState() {
    const role = localStorage.getItem("userRole") || "";
    const maPhongBan = localStorage.getItem("MaPhongBan") || "";
    const isKhoa = localStorage.getItem("isKhoa") === "1";

    const APP_DEPARTMENTS = window.APP_DEPARTMENTS || {};
    const APP_ROLES = window.APP_ROLES || {};

    const daoTaoCode = APP_DEPARTMENTS.daoTao || "DAOTAO";
    const ncHtptCode = APP_DEPARTMENTS.ncHtpt || "NC&HTPT";

    const troLyPhongRole = APP_ROLES.troLy_phong || "Trợ lý";
    const lanhDaoPhongRole = APP_ROLES.lanhDao_phong || "Lãnh đạo phòng";
    const lanhDaoKhoaRole = APP_ROLES.lanhDao_khoa || "Lãnh đạo khoa";
    const gvCnbmKhoaRole = APP_ROLES.gv_cnbm_khoa || APP_ROLES.gv_cnbm || "GV_CNBM";

    const isDaoTaoApprover =
      maPhongBan === daoTaoCode &&
      (role === troLyPhongRole || role === lanhDaoPhongRole);

    const isVienLanhDao =
      maPhongBan === ncHtptCode && role === lanhDaoPhongRole;

    const isVienTroLy =
      maPhongBan === ncHtptCode && role === troLyPhongRole;

    // Viện NC: chỉ Lãnh đạo phòng được duyệt cấp Viện; Đào tạo giữ nguyên.
    const canApprove = isDaoTaoApprover || isVienLanhDao;

    const canApproveKhoa =
      role === lanhDaoKhoaRole &&
      maPhongBan !== daoTaoCode &&
      maPhongBan !== ncHtptCode;

    const canEdit =
      canApprove || isVienTroLy || canApproveKhoa || role === gvCnbmKhoaRole;
    const canDelete = canEdit;
    const canInput = canEdit;
    const canImport =
      (isKhoa && (role === gvCnbmKhoaRole || role === lanhDaoKhoaRole)) ||
      isVienLanhDao ||
      isVienTroLy;

    return {
      role,
      maPhongBan,
      isKhoa,
      canApprove,
      canApproveKhoa,
      canEdit,
      canDelete,
      canInput,
      canImport,
    };
  }

  window.NCKH_V3.permissions = {
    getPermissionState,
  };
})();
