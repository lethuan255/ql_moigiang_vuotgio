const createPoolConnection = require("../../config/databasePool");
const LogService = require("../logService");

const { NCKH_TYPE_OPTIONS } = require("../../config/nckh_v3/types");
const { validateApprovalValue } = require("../../validators/nckh_v3/approval.validator");
const { toDateOnlyString } = require("../../utils/dateOnly");

const nckhChungRepo = require("../../repositories/nckh_v3/nckhChung.repo");
const nckhSoTietRepo = require("../../repositories/nckh_v3/nckhSoTiet.repo");
const phongBanRepo = require("../../repositories/nckh_v3/phongBan.repo");

const typeMetaByLoai = new Map(
  (NCKH_TYPE_OPTIONS || []).map((item) => [String(item.loaiNckh || ""), item])
);

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const HOI_DONG_ROLE_LABELS = {
  chu_tich: "Chủ tịch",
  phan_bien: "Phản biện",
  uy_vien: "Ủy viên",
};

const toParticipantDisplay = (participant) => {
  const isExternal = participant.nhanvien_id === null || participant.nhanvien_id === undefined;
  const soTiet = round2(Number(participant.so_tiet || 0)).toFixed(2);

  if (isExternal) {
    const ten = String(participant.ten_ngoai || "").trim() || "Không rõ tên";
    const donViNgoai = String(participant.don_vi_ngoai || "").trim() || "Chưa có";
    return {
      key: `ngoai:${ten.toLowerCase()}|${donViNgoai.toLowerCase()}|${participant.vai_tro || ""}`,
      nameOnly: ten,
      display: `${ten} - ${donViNgoai} (${soTiet} tiết)`,
      sortId: Number(participant.id || 0),
      hours: Number(participant.so_tiet || 0),
      isExternal: true,
    };
  }

  const tenNhanVien = String(participant.TenNhanVien || "").trim() || "Không rõ tên";
  const khoa = String(participant.MaPhongBan || "").trim() || "Chưa có";
  const nhanVienId = Number(participant.nhanvien_id || 0);

  return {
    key: `noi:${nhanVienId}|${participant.vai_tro || ""}`,
    nameOnly: tenNhanVien,
    display: `${tenNhanVien} - ${khoa} (${soTiet} tiết)`,
    sortId: Number(participant.id || 0),
    hours: Number(participant.so_tiet || 0),
    isExternal: false,
  };
};

const mergeParticipantsByRole = (participantRows, role) => {
  const map = new Map();
  const roles = Array.isArray(role) ? role : [role];

  for (const row of participantRows) {
    if (!roles.includes(String(row.vai_tro || ""))) continue;

    const normalized = toParticipantDisplay(row);
    if (!map.has(normalized.key)) {
      map.set(normalized.key, normalized);
      continue;
    }

    const current = map.get(normalized.key);
    const nextHours = round2(Number(current.hours || 0) + Number(normalized.hours || 0));
    const displayBase = current.display.replace(/ \([0-9]+(?:\.[0-9]+)? tiết\)$/u, "");

    map.set(normalized.key, {
      ...current,
      hours: nextHours,
      sortId: Math.min(Number(current.sortId || 0), Number(normalized.sortId || 0)),
      display: `${displayBase} (${nextHours.toFixed(2)} tiết)`,
      isExternal: current.isExternal,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.sortId - b.sortId);
};

const buildHoiDongSummary = (participantRows) => {
  const roleOrder = ["chu_tich", "phan_bien", "uy_vien"];
  const names = [];
  const displays = [];
  const items = [];

  roleOrder.forEach((role) => {
    const label = HOI_DONG_ROLE_LABELS[role] || role;
    const merged = mergeParticipantsByRole(participantRows, role);
    merged.forEach((item) => {
      names.push(`${item.nameOnly} (${label})`);
      const displayText = `${item.display} - ${label}`;
      displays.push(displayText);
      items.push({
        display: displayText,
        isExternal: Boolean(item.isExternal),
      });
    });
  });

  return {
    nameText: names.join(", "),
    displayText: displays.join("\n"),
    items,
  };
};

const buildParticipantSummary = (participantRows) => {
  const map = new Map();

  for (const participant of participantRows) {
    const isExternal = participant.nhanvien_id === null || participant.nhanvien_id === undefined;
    const name = isExternal
      ? String(participant.ten_ngoai || "").trim() || "Không rõ tên"
      : String(participant.TenNhanVien || "").trim() || "Không rõ tên";
    const unit = isExternal
      ? String(participant.don_vi_ngoai || "").trim()
      : String(participant.MaPhongBan || "").trim();
    const key = isExternal
      ? `external:${name.toLowerCase()}|${unit.toLowerCase()}`
      : `employee:${Number(participant.nhanvien_id)}`;

    const current = map.get(key) || { key, name, unit, hours: 0, isExternal };
    current.hours = round2(Number(current.hours) + Number(participant.so_tiet || 0));
    map.set(key, current);
  }

  return Array.from(map.values());
};

const toSummaryRecord = (row) => {
  const meta = typeMetaByLoai.get(String(row.loai_nckh || "")) || null;
  const rawId = row.id ?? row.ID;

  return {
    id: Number(rawId),
    loaiNckh: row.loai_nckh,
    typeSlug: meta ? meta.value : null,
    loaiNckhLabel: meta ? meta.label : row.loai_nckh,
    phanLoai: row.phan_loai || "",
    tenCongTrinh: row.ten_cong_trinh || "",
    maSo: row.ma_so || "",
    xepLoai: row.xep_loai || "",
    ngayNghiemThu: toDateOnlyString(row.ngay_nghiem_thu),
    tenTapChi: row.ten_tap_chi || null,
    issnIsbn: row.issn_isbn || null,
    doi: row.doi || null,
    linkMinhChung: row.link_minh_chung || null,
    volumn: row.volumn || null,
    number: row.number || null,
    page: row.page || null,
    tacGiaChinh: row.tac_gia_chinh || "",
    thanhVien: row.thanh_vien || "",
    namHoc: row.nam_hoc,
    tongSoTiet: round2(Number(row.tong_so_tiet || 0)),
    khoaDuyet: Number(row.khoa_duyet || 0),
    vienNcDuyet: Number(row.vien_nc_duyet || 0),
    fileMinhChung: row.file_minh_chung || null,
    createdAt: row.created_at || null,
  };
};

const list = async (namHoc, khoaId) => {
  if (!namHoc) {
    throw new Error("Thiếu năm học");
  }

  let safeKhoaId = String(khoaId || "ALL").trim() || "ALL";

  let connection;
  try {
    connection = await createPoolConnection();

    if (safeKhoaId !== "ALL" && isNaN(Number(safeKhoaId))) {
      const pb = await phongBanRepo.findByCode(connection, safeKhoaId);
      if (pb) {
        safeKhoaId = String(pb.id);
      } else {
        safeKhoaId = "0";
      }
    }

    const rows = await nckhChungRepo.listUnified(connection, String(namHoc).trim(), safeKhoaId);
    const records = rows.map(toSummaryRecord);

    if (!records.length) {
      return records;
    }

    const participants = await nckhSoTietRepo.getByNckhIds(connection, records.map((item) => item.id));
    const participantsByRecordId = new Map();

    for (const participant of participants) {
      const recordId = Number(participant.nckh_id || 0);
      if (!participantsByRecordId.has(recordId)) {
        participantsByRecordId.set(recordId, []);
      }
      participantsByRecordId.get(recordId).push(participant);
    }

    return records.map((record) => {
      const recordParticipants = participantsByRecordId.get(record.id) || [];
      const participantSummary = buildParticipantSummary(recordParticipants);
      if (record.loaiNckh === "HOIDONG") {
        const hoiDongSummary = buildHoiDongSummary(recordParticipants);
        return {
          ...record,
          participantSummary,
          tacGiaChinh: hoiDongSummary.nameText,
          thanhVien: "",
          tacGiaChinhDisplay: hoiDongSummary.displayText,
          thanhVienDisplay: "",
          tacGiaChinhItems: hoiDongSummary.items || [],
          thanhVienItems: [],
        };
      }

      const tacGia = mergeParticipantsByRole(recordParticipants, ["tac_gia", "tac_gia_lien_he"]);
      const thanhVien = mergeParticipantsByRole(recordParticipants, "thanh_vien");

      return {
        ...record,
        participantSummary,
        tacGiaChinh: tacGia.map((item) => item.nameOnly).join(", "),
        thanhVien: thanhVien.map((item) => item.nameOnly).join(", "),
        tacGiaChinhDisplay: tacGia.map((item) => item.display).join("\n"),
        thanhVienDisplay: thanhVien.map((item) => item.display).join("\n"),
        tacGiaChinhItems: tacGia.map((item) => ({ display: item.display, isExternal: Boolean(item.isExternal) })),
        thanhVienItems: thanhVien.map((item) => ({ display: item.display, isExternal: Boolean(item.isExternal) })),
      };
    });
  } finally {
    if (connection) connection.release();
  }
};

const detail = async (id) => {
  let connection;
  try {
    connection = await createPoolConnection();

    const main = await nckhChungRepo.findById(connection, Number(id));
    if (!main) return null;

    const participants = await nckhSoTietRepo.getByNckhId(connection, Number(id));
    const meta = typeMetaByLoai.get(String(main.loai_nckh || "")) || null;

    const rawId = main.id ?? main.ID;

    return {
      id: Number(rawId),
      loaiNckh: main.loai_nckh,
      typeSlug: meta ? meta.value : null,
      loaiNckhLabel: meta ? meta.label : main.loai_nckh,
      phanLoai: main.phan_loai || "",
      tenCongTrinh: main.ten_cong_trinh || "",
      maSo: main.ma_so || "",
      xepLoai: main.xep_loai || "",
      ngayNghiemThu: toDateOnlyString(main.ngay_nghiem_thu),
      namHoc: main.nam_hoc,
      tongSoTiet: round2(Number(main.tong_so_tiet || 0)),
      khoaDuyet: Number(main.khoa_duyet || 0),
      vienNcDuyet: Number(main.vien_nc_duyet || 0),
      soQuyetDinh: main.so_quyet_dinh || null,
      capNhiemVu: main.cap_nhiem_vu || null,
      kinhPhi: main.kinh_phi || null,
      tenTapChi: main.ten_tap_chi || null,
      soBao: main.so_bao || null,
      soTrichDan: main.so_trich_dan ?? null,
      issnIsbn: main.issn_isbn || null,
      doi: main.doi || null,
      linkMinhChung: main.link_minh_chung || null,
      volumn: main.volumn || null,
      number: main.number || null,
      page: main.page || null,
      coQuanChuTri: main.co_quan_chu_tri || null,
      coQuanChuQuan: main.co_quan_chu_quan || null,
      thuocNhiemVu: main.thuoc_nhiem_vu || null,
      linhVucNghienCuu: main.linh_vuc_nghien_cuu || null,
      kinhPhiNamNhat: main.kinh_phi_nam_nhat || null,
      kinhPhiNamHai: main.kinh_phi_nam_hai || null,
      kinhPhiNamBa: main.kinh_phi_nam_ba || null,
      nguonKinhPhi: main.nguon_kinh_phi || null,
      ngayQuyetDinh: toDateOnlyString(main.ngay_quyet_dinh),
      thuocDeTai: main.thuoc_de_tai || null,
      fileMinhChung: main.file_minh_chung || null,
      participants: participants.map((item) => ({
        id: item.id,
        nhanvienId: item.nhanvien_id,
        vaiTro: item.vai_tro,
        tenNhanVien: item.TenNhanVien || item.ten_ngoai || "",
        tenNgoai: item.ten_ngoai || null,
        donViNgoai: item.don_vi_ngoai || null,
        maPhongBan: item.MaPhongBan || null,
        soTiet: round2(Number(item.so_tiet || 0)),
        namThucHien: Number(item.nam_thuc_hien || 1),
      })),
    };
  } finally {
    if (connection) connection.release();
  }
};

const updateKhoaApproval = async (id, value) => {
  const khoaDuyet = validateApprovalValue(value, "khoaDuyet");

  let connection;
  try {
    connection = await createPoolConnection();
    await connection.beginTransaction();

    const current = await nckhChungRepo.findById(connection, Number(id));
    if (!current) throw new Error("Không tìm thấy công trình");

    if (khoaDuyet === 0 && Number(current.vien_nc_duyet) === 1) {
      throw new Error("Không thể bỏ duyệt khoa khi viện đã duyệt");
    }

    if (khoaDuyet === 0) {
      await nckhChungRepo.setKhoaApproval(connection, Number(id), 0, 0);
    } else {
      await nckhChungRepo.setKhoaApproval(connection, Number(id), 1);
    }

    await connection.commit();
    return { id: Number(id), khoaDuyet };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
};

const updateVienApproval = async (id, value) => {
  const vienNcDuyet = validateApprovalValue(value, "vienNcDuyet");

  let connection;
  try {
    connection = await createPoolConnection();
    await connection.beginTransaction();

    const current = await nckhChungRepo.findById(connection, Number(id));
    if (!current) throw new Error("Không tìm thấy công trình");

    if (vienNcDuyet === 1 && Number(current.khoa_duyet) !== 1) {
      throw new Error("Không thể duyệt viện khi khoa chưa duyệt");
    }

    if (vienNcDuyet === 0) {
      await nckhChungRepo.setVienApproval(connection, Number(id), 0, 0);
    } else {
      await nckhChungRepo.setVienApproval(connection, Number(id), 1);
    }

    await connection.commit();
    return { id: Number(id), vienNcDuyet };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
};

const getFilters = async () => {
  let connection;
  try {
    connection = await createPoolConnection();
    const khoaList = await phongBanRepo.listKhoa(connection);

    let namHocList = [];
    try {
      const [namRows] = await connection.query(`
        SELECT DISTINCT val as NamHoc FROM (
          SELECT NamHoc AS val FROM namhoc WHERE NamHoc IS NOT NULL AND NamHoc <> ''
          UNION
          SELECT nam_hoc AS val FROM nckh_chung WHERE nam_hoc IS NOT NULL AND nam_hoc <> ''
        ) t
        ORDER BY val DESC
      `);
      namHocList = (namRows || []).map((r) => r.NamHoc).filter(Boolean);
    } catch (e) {
      console.error("[NCKH V3] getFilters namHoc error:", e);
    }

    let activeNamHoc = null;
    try {
      const [activeRows] = await connection.query(
        "SELECT NamHoc FROM namhoc WHERE trangthai = 1 LIMIT 1"
      );
      if (activeRows && activeRows.length > 0) {
        activeNamHoc = activeRows[0].NamHoc;
      }
    } catch (e) {
      console.error("[NCKH V3] getFilters activeNamHoc error:", e);
    }

    return { khoaList, namHocList, activeNamHoc };
  } finally {
    if (connection) connection.release();
  }
};

const updateBulkApprovals = async (updates) => {
  if (!Array.isArray(updates) || updates.length === 0) {
    throw new Error("Danh sách cập nhật không hợp lệ");
  }

  // Bỏ duyệt viện thì bắt buộc bỏ duyệt khoa theo.
  const normalizedUpdates = updates.map((update) => {
    if (update && Number(update.vienNcDuyet) === 0) {
      return { ...update, khoaDuyet: 0 };
    }
    return { ...update };
  });

  let connection;
  try {
    connection = await createPoolConnection();
    await connection.beginTransaction();

    // Validate each update and check constraints
    for (const update of normalizedUpdates) {
      const { id, khoaDuyet, vienNcDuyet } = update;

      if (!id) {
        throw new Error("ID công trình không hợp lệ");
      }

      const current = await nckhChungRepo.findById(connection, Number(id));
      if (!current) {
        throw new Error(`Không tìm thấy công trình với ID ${id}`);
      }

      // Validate khoa approval constraints
      if (khoaDuyet === 0 && Number(current.vien_nc_duyet) === 1 && vienNcDuyet !== 0) {
        throw new Error(`Không thể bỏ duyệt khoa của công trình "${current.ten_cong_trinh}" khi viện đã duyệt`);
      }

      // Validate vien approval constraints
      const effectiveKhoaDuyet = khoaDuyet !== undefined ? Number(khoaDuyet) : Number(current.khoa_duyet);
      if (vienNcDuyet === 1 && effectiveKhoaDuyet !== 1) {
        throw new Error(`Không thể duyệt viện của công trình "${current.ten_cong_trinh}" khi khoa chưa duyệt`);
      }
    }

    // All validations passed, proceed with updates
    await nckhChungRepo.bulkUpdateApprovals(connection, normalizedUpdates);
    await connection.commit();

    return {
      success: true,
      message: `Cập nhật thành công ${normalizedUpdates.length} công trình`,
      count: normalizedUpdates.length,
    };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
};

const removeRecord = async (id, userContext) => {
  let connection;
  try {
    connection = await createPoolConnection();
    await connection.beginTransaction();

    const current = await nckhChungRepo.findById(connection, Number(id));
    if (!current) {
      throw new Error("Không tìm thấy công trình");
    }

    if (Number(current.khoa_duyet) === 1 || Number(current.vien_nc_duyet) === 1) {
      throw new Error("Không được xóa công trình đã duyệt");
    }

    await nckhSoTietRepo.deleteByNckhId(connection, Number(id));
    await nckhChungRepo.deleteById(connection, Number(id));

    await connection.commit();

    try {
      await LogService.logChange(
        userContext.userId,
        userContext.userName,
        "NCKH V3",
        `Xóa công trình NCKH ID ${id} (Tên: "${current.ten_cong_trinh}") từ danh sách chung`
      );
    } catch (err) {
      console.error("[NCKH V3] Log failed:", err.message);
    }

    return { id: Number(id) };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
};

module.exports = {
  list,
  detail,
  removeRecord,
  updateKhoaApproval,
  updateVienApproval,
  updateBulkApprovals,
  getFilters,
};
