"use strict";

/**
 * Resolve configured role and department codes from environment variables.
 * Uses the .env values as defaults so tests and runtime behave consistently.
 */
const getRoleConfig = () => ({
  daoTao: process.env.DAO_TAO || "DAOTAO",
  ncHtpt: process.env.VIEN_NCKH_HTPT || "NC&HTPT",
  troLyPhong: process.env.ROLE_PHONGBAN_TROLY || "Trợ lý",
  lanhDaoPhong: process.env.ROLE_PHONGBAN_LANHDAO || "Lãnh đạo phòng",
  thuongPhong: process.env.ROLE_PHONGBAN_THUONG || process.env.THUONG || "Thường",
  lanhDaoKhoa: process.env.ROLE_KHOA_LANHDAO || "Lãnh đạo khoa",
  gvCnbmKhoa: process.env.ROLE_KHOA_GV_CNBM || "GV_CNBM",
});

/**
 * Extract normalized actor attributes from an Express session object.
 */
const getActor = (session = {}) => ({
  role: session?.role || session?.Quyen || "",
  maPhongBan: session?.MaPhongBan || "",
  isKhoa: session?.isKhoa === 1 || session?.isKhoa === "1",
});

/**
 * Compute full NCKH V3 permission flags for the given session.
 *
 * Rules for Viện nghiên cứu (NC&HTPT):
 * - Lãnh đạo phòng: full rights (view, input, edit, delete, import, approve Viện)
 * - Trợ lý: view, input, edit, delete, import (NO approve Viện)
 * - Thường: view only
 * Rules for Phòng Đào tạo (DAOTAO): unchanged (both Trợ lý and Lãnh đạo phòng can approve/edit).
 */
const getPermissionState = (session = {}) => {
  const { role, maPhongBan, isKhoa } = getActor(session);
  const {
    daoTao,
    ncHtpt,
    troLyPhong,
    lanhDaoPhong,
    lanhDaoKhoa,
    gvCnbmKhoa,
  } = getRoleConfig();

  const isDaoTaoApprover =
    maPhongBan === daoTao &&
    (role === troLyPhong || role === lanhDaoPhong);

  const isVienLanhDao =
    maPhongBan === ncHtpt && role === lanhDaoPhong;

  const isVienTroLy =
    maPhongBan === ncHtpt && role === troLyPhong;

  const canApprove = isDaoTaoApprover || isVienLanhDao;

  const canApproveKhoa =
    role === lanhDaoKhoa &&
    maPhongBan !== daoTao &&
    maPhongBan !== ncHtpt;

  const canEdit =
    canApprove ||
    isVienTroLy ||
    canApproveKhoa ||
    role === gvCnbmKhoa;

  const canDelete = canEdit;
  const canInput = canEdit;

  const canImport = isVienLanhDao || isVienTroLy;
  const canImportUi =
    canImport ||
    (isKhoa && (role === gvCnbmKhoa || role === lanhDaoKhoa));

  return {
    role,
    maPhongBan,
    isKhoa,
    canApprove,
    canApproveVien: canApprove,
    canApproveKhoa,
    canEdit,
    canDelete,
    canInput,
    canImport,
    canImportUi,
  };
};

const canInput = (session) => getPermissionState(session).canInput;
const canEdit = (session) => getPermissionState(session).canEdit;
const canDelete = (session) => getPermissionState(session).canDelete;
const canApproveVien = (session) => getPermissionState(session).canApproveVien;
const canApproveKhoa = (session) => getPermissionState(session).canApproveKhoa;
const canImport = (session) => getPermissionState(session).canImport;

module.exports = {
  getRoleConfig,
  getActor,
  getPermissionState,
  canInput,
  canEdit,
  canDelete,
  canApproveVien,
  canApproveKhoa,
  canImport,
};
