const createPoolConnection = require("../../config/databasePool");
const phongBanRepo = require("../../repositories/nckh_v3/phongBan.repo");
const detailStatsRepo = require("../../repositories/nckh_v3/detailStats.repo");
const statsService = require("./stats.service");
const { NCKH_TYPE_OPTIONS, getTypeByValue } = require("../../config/nckh_v3/types");
const { getDetailColumns } = require("../../config/nckh_v3/detailFields");
const { STATS_SCOPE, normalizeStatsScope } = require("../../config/nckh_v3/statsScope");
const { toDateOnlyString } = require("../../utils/dateOnly");

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const typeMetaByLoai = new Map(
  (NCKH_TYPE_OPTIONS || []).map((item) => [String(item.loaiNckh || "").toUpperCase(), item])
);

const ROLE_LABELS = {
  tac_gia: "Tác giả",
  tac_gia_lien_he: "Tác giả liên hệ",
  thanh_vien: "Thành viên",
  chu_tich: "Chủ tịch",
  thu_ky: "Thư ký",
  phan_bien: "Phản biện",
  uy_vien: "Ủy viên",
};

const normalizeText = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (m) => (m === "đ" ? "d" : "D"))
    .toLowerCase()
    .trim();

const formatHoursVN = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0,00";
  return num.toFixed(2).replace(".", ",");
};

const resolveTypeFilter = (typeInput) => {
  const raw = String(typeInput || "ALL").trim();
  if (!raw || raw.toUpperCase() === "ALL") {
    return { isAll: true, loaiNckh: "ALL", typeMeta: null };
  }

  const bySlug = getTypeByValue(raw);
  if (bySlug) {
    return { isAll: false, loaiNckh: bySlug.loaiNckh, typeMeta: bySlug };
  }

  const byLoai = typeMetaByLoai.get(raw.toUpperCase());
  if (byLoai) {
    return { isAll: false, loaiNckh: byLoai.loaiNckh, typeMeta: byLoai };
  }

  throw new Error(`Mục NCKH không hợp lệ: ${raw}`);
};

const mergeParticipants = (participantRows) => {
  const map = new Map();

  for (const row of participantRows || []) {
    const isExternal = row.nhanvien_id === null || row.nhanvien_id === undefined;
    const role = String(row.vai_tro || "thanh_vien").trim();
    const name = isExternal
      ? String(row.ten_ngoai || "").trim() || "Không rõ tên"
      : String(row.TenNhanVien || "").trim() || "Không rõ tên";
    const unit = isExternal
      ? String(row.don_vi_ngoai || "").trim()
      : String(row.pb_ma || row.pb_ten || "").trim();
    const key = isExternal
      ? `ext:${normalizeText(name)}|${normalizeText(unit)}|${role}`
      : `int:${Number(row.nhanvien_id)}|${role}`;

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        nhanvienId: isExternal ? null : Number(row.nhanvien_id),
        pbId: row.pb_id !== null && row.pb_id !== undefined ? Number(row.pb_id) : null,
        pbMa: row.pb_ma || null,
        pbTen: row.pb_ten || null,
        isExternal,
        name,
        unit,
        role,
        roleLabel: ROLE_LABELS[role] || role,
        hours: round2(Number(row.so_tiet || 0)),
        sortId: Number(row.id || 0),
      });
    } else {
      existing.hours = round2(existing.hours + Number(row.so_tiet || 0));
    }
  }

  return Array.from(map.values()).sort((a, b) => a.sortId - b.sortId);
};

const formatNameList = (items) =>
  items
    .map((item) => (item.unit ? `${item.name} (${item.unit})` : item.name))
    .join("; ");

const mapDetailRecord = (row, participantRows, { safeKhoaId, safeLecturerId }) => {
  const loaiUpper = String(row.loai_nckh || "").toUpperCase();
  const typeMeta = typeMetaByLoai.get(loaiUpper) || null;
  const merged = mergeParticipants(participantRows);

  const maxNamThucHien = Math.max(
    1,
    ...(participantRows || []).map((p) => Number(p.nam_thuc_hien || 1))
  );

  const isBaiBao = loaiUpper === "BAIBAO";
  const isHoiDong = loaiUpper === "HOIDONG";

  const tacGiaChinhList = merged.filter((p) =>
    isBaiBao ? p.role === "tac_gia" : p.role === "tac_gia" || p.role === "tac_gia_lien_he"
  );
  const tacGiaLienHeList = merged.filter((p) => p.role === "tac_gia_lien_he");
  const thanhVienList = merged.filter((p) => p.role === "thanh_vien");

  const chuTichList = merged.filter((p) => p.role === "chu_tich");
  const thuKyList = merged.filter((p) => p.role === "thu_ky");
  const phanBienList = merged.filter((p) => p.role === "phan_bien");
  const uyVienList = merged.filter((p) => p.role === "uy_vien");

  const khoaSet = new Set();
  merged.forEach((p) => {
    if (!p.isExternal) {
      const label = p.pbMa || p.pbTen;
      if (label) khoaSet.add(label);
    }
  });

  const chiTietPhanBo = merged
    .map((p) => {
      const unitPart = p.unit ? ` - ${p.unit}` : "";
      return `${p.name}${unitPart} (${p.roleLabel}: ${formatHoursVN(p.hours)} tiết)`;
    })
    .join("; ");

  let vaiTroGiangVien = "";
  let soTietGiangVien = 0;
  if (safeLecturerId) {
    const matchedLecturer = merged.filter((p) => p.nhanvienId === safeLecturerId);
    vaiTroGiangVien = [...new Set(matchedLecturer.map((p) => p.roleLabel))].join(", ");
    soTietGiangVien = round2(
      matchedLecturer.reduce((sum, p) => sum + Number(p.hours || 0), 0)
    );
  }

  let tongSoTietKhoa = 0;
  if (safeKhoaId !== "ALL") {
    const numKhoaId = Number(safeKhoaId);
    tongSoTietKhoa = round2(
      merged
        .filter((p) => !p.isExternal && p.pbId === numKhoaId)
        .reduce((sum, p) => sum + Number(p.hours || 0), 0)
    );
  }

  const khoaDuyet = Number(row.khoa_duyet || 0);
  const vienNcDuyet = Number(row.vien_nc_duyet || 0);

  return {
    id: Number(row.id),
    loaiNckh: loaiUpper,
    typeSlug: typeMeta ? typeMeta.value : null,
    loaiNckhLabel: typeMeta ? typeMeta.label : loaiUpper,
    namHoc: row.nam_hoc || "",
    maSo: row.ma_so || "",
    tenCongTrinh: row.ten_cong_trinh || "",
    phanLoai: row.phan_loai || "",
    capNhiemVu: row.cap_nhiem_vu || "",
    thuocNhiemVu: row.thuoc_nhiem_vu || "",
    linhVucNghienCuu: row.linh_vuc_nghien_cuu || "",
    soQuyetDinh: row.so_quyet_dinh || "",
    ngayQuyetDinh: toDateOnlyString(row.ngay_quyet_dinh),
    ngayNghiemThu: toDateOnlyString(row.ngay_nghiem_thu),
    xepLoai: row.xep_loai || "",
    coQuanChuTri: row.co_quan_chu_tri || "",
    coQuanChuQuan: row.co_quan_chu_quan || "",
    kinhPhi: row.kinh_phi || "",
    kinhPhiNamNhat: row.kinh_phi_nam_nhat || "",
    kinhPhiNamHai: row.kinh_phi_nam_hai || "",
    kinhPhiNamBa: row.kinh_phi_nam_ba || "",
    nguonKinhPhi: row.nguon_kinh_phi || "",
    tenTapChi: row.ten_tap_chi || "",
    soBao: row.so_bao || "",
    soTrichDan: row.so_trich_dan ?? null,
    issnIsbn: row.issn_isbn || "",
    doi: row.doi || "",
    volumn: row.volumn || "",
    number: row.number || "",
    page: row.page || "",
    linkMinhChung: row.link_minh_chung || "",
    thuocDeTai: row.thuoc_de_tai || "",
    fileMinhChung: row.file_minh_chung || "",
    soNamThucHien: maxNamThucHien,
    tacGiaChinh: isHoiDong ? formatNameList(chuTichList) : formatNameList(tacGiaChinhList),
    tacGiaLienHe: formatNameList(tacGiaLienHeList),
    thanhVien: formatNameList(thanhVienList),
    chuTich: formatNameList(chuTichList),
    thuKy: formatNameList(thuKyList),
    phanBien: formatNameList(phanBienList),
    uyVien: formatNameList(uyVienList),
    khoaDonVi: Array.from(khoaSet).join(", "),
    chiTietPhanBo,
    vaiTroGiangVien,
    soTietGiangVien,
    tongSoTietKhoa,
    tongSoTiet: round2(Number(row.tong_so_tiet || 0)),
    khoaDuyet,
    vienNcDuyet,
    khoaDuyetText: khoaDuyet === 1 ? "Đã duyệt" : "Chưa duyệt",
    vienNcDuyetText: vienNcDuyet === 1 ? "Đã duyệt" : "Chưa duyệt",
    createdAt: row.created_at || null,
  };
};

const matchesKeyword = (record, normalizedKeyword) => {
  if (!normalizedKeyword) return true;
  const haystack = normalizeText(
    [
      record.namHoc,
      record.maSo,
      record.tenCongTrinh,
      record.phanLoai,
      record.capNhiemVu,
      record.thuocNhiemVu,
      record.thuocDeTai,
      record.linhVucNghienCuu,
      record.soQuyetDinh,
      record.xepLoai,
      record.coQuanChuTri,
      record.coQuanChuQuan,
      record.nguonKinhPhi,
      record.tenTapChi,
      record.soBao,
      record.issnIsbn,
      record.doi,
      record.tacGiaChinh,
      record.tacGiaLienHe,
      record.thanhVien,
      record.chuTich,
      record.thuKy,
      record.phanBien,
      record.uyVien,
      record.khoaDonVi,
      record.chiTietPhanBo,
    ].join(" ")
  );
  return haystack.includes(normalizedKeyword);
};

const getFilters = async () => {
  const baseFilters = await statsService.getFilters();
  let connection;
  try {
    connection = await createPoolConnection();
    const lecturerRows = await detailStatsRepo.listLecturersForFilter(connection);
    const lecturers = (lecturerRows || []).map((row) => ({
      id: Number(row.id),
      maNhanVien: row.MaNhanVien || "",
      tenNhanVien: String(row.TenNhanVien || "").trim(),
      maPhongBan: row.MaPhongBan || "",
      khoaId: row.khoaId !== null && row.khoaId !== undefined ? Number(row.khoaId) : null,
      tenPhongBan: row.TenPhongBan || "",
    }));

    return {
      ...baseFilters,
      lecturers,
      typeOptions: NCKH_TYPE_OPTIONS.map((item) => ({
        value: item.value,
        label: item.label,
        loaiNckh: item.loaiNckh,
      })),
    };
  } finally {
    if (connection) connection.release();
  }
};

const getDetailRecords = async ({
  namHoc,
  namHocFrom,
  namHocTo,
  type = "de-tai-du-an",
  khoaId = "ALL",
  lecturerId = "",
  keyword = "",
  scope = STATS_SCOPE.OFFICIAL,
}) => {
  const hasRange = Boolean(String(namHocFrom || "").trim() || String(namHocTo || "").trim());
  const yearRange = hasRange
    ? {
        namHocFrom: String(namHocFrom || "").trim(),
        namHocTo: String(namHocTo || "").trim(),
      }
    : null;
  const namHocFilter = statsService.resolveNamHocFilter(namHoc || namHocFrom, yearRange);
  const typeFilter = resolveTypeFilter(type);
  const safeKhoaId = String(khoaId || "ALL").trim() || "ALL";
  const rawLecturerId = String(lecturerId || "").trim();
  const safeLecturerId = rawLecturerId ? Number(rawLecturerId) : null;
  if (rawLecturerId && (!Number.isInteger(safeLecturerId) || safeLecturerId <= 0)) {
    throw new Error("lecturerId không hợp lệ");
  }

  const normalizedScope = normalizeStatsScope(scope);
  const columnContext = {
    hasKhoaFilter: safeKhoaId !== "ALL",
    hasLecturerFilter: Boolean(safeLecturerId),
  };

  let connection;
  try {
    connection = await createPoolConnection();

    const rows = await detailStatsRepo.listDetailRecords(connection, {
      namHoc: namHocFilter.namHoc,
      fromYear: namHocFilter.fromYear,
      toYear: namHocFilter.toYear,
      loaiNckh: typeFilter.loaiNckh,
      khoaId: safeKhoaId,
      lecturerId: safeLecturerId,
      scope: normalizedScope,
    });

    const ids = rows.map((row) => Number(row.id));
    const participantRows = await detailStatsRepo.listParticipantsByNckhIds(connection, ids);

    const participantsByRecordId = new Map();
    for (const p of participantRows) {
      const recordId = Number(p.nckh_id);
      if (!participantsByRecordId.has(recordId)) {
        participantsByRecordId.set(recordId, []);
      }
      participantsByRecordId.get(recordId).push(p);
    }

    const normalizedKeyword = normalizeText(keyword);
    const mapped = rows
      .map((row) =>
        mapDetailRecord(row, participantsByRecordId.get(Number(row.id)) || [], {
          safeKhoaId,
          safeLecturerId,
        })
      )
      .filter((record) => matchesKeyword(record, normalizedKeyword));

    let khoaInfo = null;
    if (safeKhoaId !== "ALL") {
      khoaInfo = await phongBanRepo.findById(connection, Number(safeKhoaId));
    }

    let lecturerInfo = null;
    if (safeLecturerId) {
      const [nvRows] = await connection.execute(
        "SELECT id_User AS id, TenNhanVien, MaPhongBan FROM nhanvien WHERE id_User = ? LIMIT 1",
        [safeLecturerId]
      );
      lecturerInfo = nvRows[0] || null;
    }

    if (!typeFilter.isAll) {
      const columns = getDetailColumns(typeFilter.typeMeta.value, columnContext);
      const totalHours = round2(
        mapped.reduce((sum, item) => sum + Number(item.tongSoTiet || 0), 0)
      );
      const totalContextHours = safeLecturerId
        ? round2(mapped.reduce((sum, item) => sum + Number(item.soTietGiangVien || 0), 0))
        : safeKhoaId !== "ALL"
          ? round2(mapped.reduce((sum, item) => sum + Number(item.tongSoTietKhoa || 0), 0))
          : totalHours;

      return {
        typeMeta: typeFilter.typeMeta,
        columns,
        records: mapped,
        summary: {
          totalRecords: mapped.length,
          totalHours,
          totalContextHours,
        },
        filterInfo: {
          khoaName: khoaInfo ? `${khoaInfo.MaPhongBan} - ${khoaInfo.TenPhongBan}` : "Tất cả khoa / đơn vị",
          lecturerName: lecturerInfo ? `${lecturerInfo.TenNhanVien}${lecturerInfo.MaPhongBan ? ` (${lecturerInfo.MaPhongBan})` : ""}` : "Tất cả giảng viên",
        },
      };
    }

    const sections = NCKH_TYPE_OPTIONS.map((opt) => {
      const typeRecords = mapped.filter((r) => r.loaiNckh === opt.loaiNckh);
      return {
        typeMeta: opt,
        columns: getDetailColumns(opt.value, columnContext),
        records: typeRecords,
        totalHours: round2(typeRecords.reduce((sum, item) => sum + Number(item.tongSoTiet || 0), 0)),
      };
    });

    return {
      isAll: true,
      sections,
      summary: {
        totalRecords: mapped.length,
        totalHours: round2(mapped.reduce((sum, item) => sum + Number(item.tongSoTiet || 0), 0)),
      },
      filterInfo: {
        khoaName: khoaInfo ? `${khoaInfo.MaPhongBan} - ${khoaInfo.TenPhongBan}` : "Tất cả khoa / đơn vị",
        lecturerName: lecturerInfo ? `${lecturerInfo.TenNhanVien}${lecturerInfo.MaPhongBan ? ` (${lecturerInfo.MaPhongBan})` : ""}` : "Tất cả giảng viên",
      },
    };
  } finally {
    if (connection) connection.release();
  }
};

module.exports = {
  getFilters,
  getDetailRecords,
  resolveTypeFilter,
};
