const { NCKH_TYPE_OPTIONS, getTypeByValue } = require("./types");

/**
 * Column definitions for each NCKH type.
 * Each column contains:
 * - key: field key in mapped detail record
 * - label: Vietnamese header shown in UI table and Excel export
 * - format: 'index' | 'text' | 'date' | 'datetime' | 'hours' | 'number' | 'link' | 'file'
 * - align: 'center' | 'left' | 'right'
 * - width: Excel column width
 * - minWidth: optional CSS min-width in px for wide text columns
 */

const COMMON_TAIL_COLUMNS = () => [
  { key: "khoaDonVi", label: "Khoa / Đơn vị", format: "text", align: "left", width: 24, minWidth: 160 },
  { key: "chiTietPhanBo", label: "Chi tiết phân bổ tiết", format: "text", align: "left", width: 42, minWidth: 260 },
  { key: "tongSoTiet", label: "Tổng số tiết", format: "hours", align: "center", width: 16 },
  { key: "khoaDuyetText", label: "Khoa duyệt", format: "text", align: "center", width: 16 },
  { key: "vienNcDuyetText", label: "Viện NC duyệt", format: "text", align: "center", width: 16 },
  { key: "linkMinhChung", label: "Link minh chứng", format: "link", align: "left", width: 30, minWidth: 180 },
  { key: "fileMinhChung", label: "File minh chứng", format: "file", align: "left", width: 28, minWidth: 170 },
  { key: "createdAt", label: "Ngày tạo", format: "date", align: "center", width: 15 },
];

/**
 * Secondary / bibliographic / administrative metadata columns that should appear
 * at the very end of the table so core fields are visible without scrolling.
 */
const SECONDARY_COLUMN_KEYS_BY_LOAI = {
  DETAI_DUAN: new Set([
    "thuocNhiemVu",
    "linhVucNghienCuu",
    "soQuyetDinh",
    "xepLoai",
    "coQuanChuTri",
    "coQuanChuQuan",
    "kinhPhiNamNhat",
    "kinhPhiNamHai",
    "kinhPhiNamBa",
    "nguonKinhPhi",
    "soNamThucHien",
  ]),
  BAIBAO: new Set([
    "issnIsbn",
    "doi",
    "volumn",
    "number",
    "page",
    "soBao",
    "soTrichDan",
    "xepLoai",
    "soQuyetDinh",
    "coQuanChuTri",
    "thuocDeTai",
    "soNamThucHien",
  ]),
  SANGKIEN: new Set(["xepLoai", "soQuyetDinh", "coQuanChuTri", "soNamThucHien"]),
  GIAITHUONG: new Set(["xepLoai", "soQuyetDinh", "coQuanChuTri", "soNamThucHien"]),
  DEXUAT: new Set(["xepLoai", "soQuyetDinh", "coQuanChuTri", "soNamThucHien"]),
  SACHGIAOTRINH: new Set(["xepLoai", "soQuyetDinh", "coQuanChuQuan", "coQuanChuTri", "soNamThucHien"]),
  HUONGDAN: new Set(["xepLoai", "soQuyetDinh", "coQuanChuTri", "soNamThucHien"]),
  HOIDONG: new Set(["xepLoai", "soQuyetDinh", "soNamThucHien"]),
};

const SPECIFIC_COLUMNS_BY_LOAI = {
  DETAI_DUAN: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Mã đề tài / Mã nhiệm vụ", format: "text", align: "center", width: 20 },
    { key: "tenCongTrinh", label: "Tên đề tài, dự án / nhiệm vụ", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Phân loại nhiệm vụ", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "capNhiemVu", label: "Phân cấp nhiệm vụ", format: "text", align: "left", width: 22, minWidth: 150 },
    { key: "thuocNhiemVu", label: "Thuộc nhiệm vụ", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "linhVucNghienCuu", label: "Lĩnh vực nghiên cứu", format: "text", align: "left", width: 24, minWidth: 160 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu / kết thúc", format: "date", align: "center", width: 20 },
    { key: "xepLoai", label: "Xếp loại / Kết quả", format: "text", align: "center", width: 18 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "coQuanChuQuan", label: "Cơ quan chủ quản", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "kinhPhi", label: "Tổng kinh phí", format: "text", align: "right", width: 18 },
    { key: "kinhPhiNamNhat", label: "Kinh phí năm nhất", format: "text", align: "right", width: 18 },
    { key: "kinhPhiNamHai", label: "Kinh phí năm hai", format: "text", align: "right", width: 18 },
    { key: "kinhPhiNamBa", label: "Kinh phí năm ba", format: "text", align: "right", width: 18 },
    { key: "nguonKinhPhi", label: "Nguồn kinh phí", format: "text", align: "left", width: 22, minWidth: 150 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Chủ nhiệm", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Thành viên", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  BAIBAO: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Chỉ số tạp chí / Mã bài báo", format: "text", align: "center", width: 22 },
    { key: "tenCongTrinh", label: "Tên bài báo", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Phân loại", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "tenTapChi", label: "Tên tạp chí / Hội thảo", format: "text", align: "left", width: 34, minWidth: 220 },
    { key: "ngayQuyetDinh", label: "Ngày được chấp nhận (Accepted)", format: "date", align: "center", width: 22 },
    { key: "ngayNghiemThu", label: "Ngày đăng / Công bố (Published)", format: "date", align: "center", width: 22 },
    { key: "issnIsbn", label: "ISSN / ISBN", format: "text", align: "center", width: 18 },
    { key: "doi", label: "DOI", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "volumn", label: "Volumn", format: "text", align: "center", width: 12 },
    { key: "number", label: "Number", format: "text", align: "center", width: 12 },
    { key: "page", label: "Page", format: "text", align: "center", width: 14 },
    { key: "soBao", label: "Số báo", format: "text", align: "center", width: 14 },
    { key: "soTrichDan", label: "Số trích dẫn", format: "number", align: "center", width: 14 },
    { key: "xepLoai", label: "Xếp loại", format: "text", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 18 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 24, minWidth: 160 },
    { key: "thuocDeTai", label: "Bài báo thuộc đề tài có mã đề tài", format: "text", align: "left", width: 28, minWidth: 220 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Tác giả đứng tên đầu (First Author)", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "tacGiaLienHe", label: "Tác giả liên hệ (Corresponding Author)", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Thành viên / Đồng tác giả", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  SANGKIEN: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Mã số sáng kiến", format: "text", align: "center", width: 20 },
    { key: "tenCongTrinh", label: "Tên sáng kiến", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Loại / Cấp sáng kiến", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "xepLoai", label: "Xếp loại / Kết quả đánh giá", format: "text", align: "center", width: 20 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Tác giả", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Thành viên", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  GIAITHUONG: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Mã số", format: "text", align: "center", width: 20 },
    { key: "tenCongTrinh", label: "Tên giải thưởng / sáng chế", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Loại / Cấp giải thưởng", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "xepLoai", label: "Xếp loại / Thứ hạng giải", format: "text", align: "center", width: 20 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Tác giả", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Thành viên", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  DEXUAT: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Mã số", format: "text", align: "center", width: 18 },
    { key: "tenCongTrinh", label: "Tên đề xuất nghiên cứu", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Cấp / Phân loại đề xuất", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "xepLoai", label: "Xếp loại / Kết quả", format: "text", align: "center", width: 18 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Người đề xuất chính", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Thành viên", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  SACHGIAOTRINH: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Số xuất bản / Mã số sách", format: "text", align: "center", width: 22 },
    { key: "tenCongTrinh", label: "Tên sách, giáo trình", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Loại sách / giáo trình", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "xepLoai", label: "Xếp loại", format: "text", align: "center", width: 18 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "coQuanChuQuan", label: "Nhà xuất bản / Cơ quan chủ quản", format: "text", align: "left", width: 28, minWidth: 180 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Tác giả / Chủ biên", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Đồng chủ biên / Thành viên", format: "text", align: "left", width: 32, minWidth: 220 },
  ],
  HUONGDAN: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Mã đề tài", format: "text", align: "center", width: 20 },
    { key: "tenCongTrinh", label: "Tên đề tài SV NCKH", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Phân loại / Xếp loại đề tài", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "xepLoai", label: "Kết quả / Xếp loại", format: "text", align: "center", width: 18 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "coQuanChuTri", label: "Cơ quan chủ trì", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "tacGiaChinh", label: "Cán bộ hướng dẫn", format: "text", align: "left", width: 28, minWidth: 200 },
    { key: "thanhVien", label: "Sinh viên / Thành viên tham gia", format: "text", align: "left", width: 34, minWidth: 220 },
  ],
  HOIDONG: [
    { key: "namHoc", label: "Năm học", format: "text", align: "center", width: 15 },
    { key: "maSo", label: "Số quyết định / Mã hội đồng", format: "text", align: "center", width: 22 },
    { key: "tenCongTrinh", label: "Tên nhiệm vụ / Hội đồng", format: "text", align: "left", width: 46, minWidth: 280 },
    { key: "phanLoai", label: "Loại hội đồng", format: "text", align: "left", width: 26, minWidth: 180 },
    { key: "capNhiemVu", label: "Cấp hội đồng", format: "text", align: "left", width: 22, minWidth: 160 },
    { key: "xepLoai", label: "Xếp loại / Kết quả", format: "text", align: "center", width: 18 },
    { key: "soQuyetDinh", label: "Số quyết định", format: "text", align: "center", width: 20 },
    { key: "ngayQuyetDinh", label: "Ngày quyết định", format: "date", align: "center", width: 16 },
    { key: "ngayNghiemThu", label: "Ngày nghiệm thu", format: "date", align: "center", width: 16 },
    { key: "soNamThucHien", label: "Số năm thực hiện", format: "number", align: "center", width: 16 },
    { key: "chuTich", label: "Chủ tịch", format: "text", align: "left", width: 24, minWidth: 170 },
    { key: "thuKy", label: "Thư ký", format: "text", align: "left", width: 24, minWidth: 170 },
    { key: "phanBien", label: "Phản biện", format: "text", align: "left", width: 26, minWidth: 190 },
    { key: "uyVien", label: "Ủy viên", format: "text", align: "left", width: 28, minWidth: 200 },
  ],
};

/**
 * Build the complete ordered column definition for a specific NCKH type and filter context.
 * @param {string} typeSlugOrLoai - Type slug (e.g. 'bai-bao-khoa-hoc') or loaiNckh (e.g. 'BAIBAO')
 * @param {object} context - { hasKhoaFilter?: boolean, hasLecturerFilter?: boolean }
 * @returns {Array<object>}
 */
const getDetailColumns = (typeSlugOrLoai, context = {}) => {
  const bySlug = getTypeByValue(typeSlugOrLoai);
  const byLoai = NCKH_TYPE_OPTIONS.find((item) => item.loaiNckh === String(typeSlugOrLoai || "").toUpperCase());
  const typeMeta = bySlug || byLoai;
  if (!typeMeta) {
    throw new Error(`Loại NCKH không hợp lệ: ${typeSlugOrLoai}`);
  }

  const baseColumns = SPECIFIC_COLUMNS_BY_LOAI[typeMeta.loaiNckh] || [];
  const secondaryKeys = SECONDARY_COLUMN_KEYS_BY_LOAI[typeMeta.loaiNckh] || new Set();
  const primaryBaseColumns = baseColumns.filter((col) => !secondaryKeys.has(col.key));
  const secondaryBaseColumns = baseColumns.filter((col) => secondaryKeys.has(col.key));
  const contextColumns = [];

  if (context.hasLecturerFilter) {
    contextColumns.push(
      { key: "vaiTroGiangVien", label: "Vai trò (GV đang lọc)", format: "text", align: "center", width: 22 },
      { key: "soTietGiangVien", label: "Số tiết (GV đang lọc)", format: "hours", align: "center", width: 18 }
    );
  }

  if (context.hasKhoaFilter) {
    contextColumns.push({
      key: "tongSoTietKhoa",
      label: "Tổng tiết đơn vị (đang lọc)",
      format: "hours",
      align: "center",
      width: 20,
    });
  }

  const tailColumns = COMMON_TAIL_COLUMNS(typeMeta);
  const insertAt = tailColumns.findIndex((col) => col.key === "tongSoTiet");
  const mergedTail = [
    ...tailColumns.slice(0, insertAt),
    ...contextColumns,
    ...tailColumns.slice(insertAt),
  ];

  return [
    { key: "stt", label: "STT", format: "index", align: "center", width: 6 },
    ...primaryBaseColumns,
    ...mergedTail,
    ...secondaryBaseColumns,
  ];
};

module.exports = {
  SPECIFIC_COLUMNS_BY_LOAI,
  getDetailColumns,
};
