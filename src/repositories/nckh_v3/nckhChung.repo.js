const createPoolConnection = require("../../config/databasePool");

const TABLE = "nckh_chung";

// Tự động kiểm tra và thêm các cột mở rộng nếu database chưa có
const REQUIRED_OPTIONAL_COLUMNS = [
  {
    name: "file_minh_chung",
    definition: "VARCHAR(500) NULL COMMENT 'Đường dẫn file minh chứng'",
  },
  {
    name: "thuoc_de_tai",
    definition: "VARCHAR(255) NULL COMMENT 'Bài báo thuộc đề tài có mã đề tài'",
  },
];

(async () => {
  let connection;
  try {
    connection = await createPoolConnection();
    const colNames = REQUIRED_OPTIONAL_COLUMNS.map((c) => `'${c.name}'`).join(", ");
    const [cols] = await connection.query(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = '${TABLE}' 
        AND COLUMN_NAME IN (${colNames})
    `);
    const existing = new Set(cols.map((row) => row.COLUMN_NAME));
    for (const col of REQUIRED_OPTIONAL_COLUMNS) {
      if (!existing.has(col.name)) {
        await connection.query(`ALTER TABLE ${TABLE} ADD COLUMN ${col.name} ${col.definition}`);
        console.log(`[NCKH V3] Đã tự động tạo cột ${col.name} trong bảng ${TABLE}`);
      }
    }
  } catch (err) {
    console.warn("[NCKH V3] Kiểm tra/tạo cột mở rộng:", err.message);
  } finally {
    if (connection) connection.release();
  }
})();

const insert = async (connection, data) => {
  const query = `
    INSERT INTO ${TABLE} (
      ten_cong_trinh,
      loai_nckh,
      phan_loai,
      nam_hoc,
      tong_so_tiet,
      khoa_duyet,
      vien_nc_duyet,
      ngay_nghiem_thu,
      xep_loai,
      ma_so,
      file_minh_chung
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  const params = [
    data.tenCongTrinh,
    data.loaiNckh,
    data.phanLoai,
    data.namHoc,
    data.tongSoTiet,
    data.khoaDuyet,
    data.vienNcDuyet,
    data.ngayNghiemThu || null,
    data.xepLoai || null,
    data.maSo || null,
    data.fileMinhChung || null,
  ];

  const [result] = await connection.execute(query, params);
  return result.insertId;
};

const updateById = async (connection, id, data) => {
  const query = `
    UPDATE ${TABLE}
    SET ten_cong_trinh = ?,
        loai_nckh = ?,
        phan_loai = ?,
        nam_hoc = ?,
        tong_so_tiet = ?,
        ngay_nghiem_thu = ?,
        xep_loai = ?,
        ma_so = ?,
        so_quyet_dinh = ?,
        cap_nhiem_vu = ?,
        kinh_phi = ?,
        ten_tap_chi = ?,
        so_bao = ?,
        so_trich_dan = ?,
        issn_isbn = ?,
        doi = ?,
        link_minh_chung = ?,
        volumn = ?,
        number = ?,
        page = ?,
        co_quan_chu_tri = ?,
        co_quan_chu_quan = ?,
        thuoc_nhiem_vu = ?,
        linh_vuc_nghien_cuu = ?,
        kinh_phi_nam_nhat = ?,
        kinh_phi_nam_hai = ?,
        kinh_phi_nam_ba = ?,
        nguon_kinh_phi = ?,
        ngay_quyet_dinh = ?,
        thuoc_de_tai = ?,
        file_minh_chung = COALESCE(?, file_minh_chung)
    WHERE id = ?
  `;

  const params = [
    data.tenCongTrinh,
    data.loaiNckh,
    data.phanLoai,
    data.namHoc,
    data.tongSoTiet,
    data.ngayNghiemThu || null,
    data.xepLoai || null,
    data.maSo || null,
    data.soQuyetDinh || null,
    data.capNhiemVu || null,
    data.kinhPhi || null,
    data.tenTapChi || null,
    data.soBao || null,
    data.soTrichDan ?? null,
    data.issnIsbn || null,
    data.doi || null,
    data.linkMinhChung || null,
    data.volumn || null,
    data.number || null,
    data.page || null,
    data.coQuanChuTri || null,
    data.coQuanChuQuan || null,
    data.thuocNhiemVu || null,
    data.linhVucNghienCuu || null,
    data.kinhPhiNamNhat || null,
    data.kinhPhiNamHai || null,
    data.kinhPhiNamBa || null,
    data.nguonKinhPhi || null,
    data.ngayQuyetDinh || null,
    data.thuocDeTai || null,
    data.fileMinhChung || null,
    id,
  ];

  const [result] = await connection.execute(query, params);
  return result.affectedRows;
};

const deleteById = async (connection, id) => {
  const [result] = await connection.execute(`DELETE FROM ${TABLE} WHERE id = ?`, [id]);
  return result.affectedRows;
};

const findById = async (connection, id) => {
  const query = `
    SELECT c.*
    FROM ${TABLE} c
    WHERE c.id = ?
    LIMIT 1
  `;
  const [rows] = await connection.execute(query, [id]);
  return rows[0] || null;
};

const listByType = async (connection, loaiNckh, namHoc, khoaId) => {
  let query = `
    SELECT c.*
    FROM ${TABLE} c
    WHERE c.loai_nckh = ? AND c.nam_hoc = ?
  `;
  const params = [loaiNckh, namHoc];

  if (khoaId !== "ALL") {
    // Lọc: có ít nhất 1 giảng viên thuộc khoa này tham gia
    query += ` AND EXISTS (
      SELECT 1 FROM nckh_so_tiet st_sub
      INNER JOIN nhanvien nv_sub ON nv_sub.id_User = st_sub.nhanvien_id
      LEFT JOIN phongban pb_sub ON (pb_sub.id = nv_sub.phongban_id OR pb_sub.MaPhongBan = nv_sub.MaPhongBan)
      WHERE st_sub.nckh_id = c.id AND pb_sub.id = ?
    )`;
    params.push(Number(khoaId));
  }

  query += " ORDER BY c.id DESC";

  const [rows] = await connection.execute(query, params);
  return rows;
};

const list = async (connection, namHoc, khoaId) =>
  listByType(connection, "DETAI_DUAN", namHoc, khoaId);

const listUnified = async (connection, namHoc, khoaId) => {
  let query = `
    SELECT
      c.id AS id,
      c.ten_cong_trinh,
      c.loai_nckh,
      c.phan_loai,
      c.nam_hoc,
      c.tong_so_tiet,
      c.khoa_duyet,
      c.vien_nc_duyet,
      c.created_at,
      c.ngay_nghiem_thu,
      c.xep_loai,
      c.ma_so,
      c.file_minh_chung,
      c.ten_tap_chi,
      c.issn_isbn,
      c.doi,
      c.link_minh_chung,
      c.volumn,
      c.number,
      c.page
    FROM ${TABLE} c
    WHERE (c.nam_hoc = ? OR REPLACE(c.nam_hoc, ' ', '') = REPLACE(?, ' ', ''))
  `;
  const params = [namHoc, namHoc];

  if (khoaId !== "ALL") {
    // Lọc: có ít nhất 1 giảng viên thuộc khoa này tham gia
    query += ` AND EXISTS (
      SELECT 1 FROM nckh_so_tiet st_sub
      INNER JOIN nhanvien nv_sub ON nv_sub.id_User = st_sub.nhanvien_id
      LEFT JOIN phongban pb_sub ON (pb_sub.id = nv_sub.phongban_id OR pb_sub.MaPhongBan = nv_sub.MaPhongBan)
      WHERE st_sub.nckh_id = c.id AND pb_sub.id = ?
    )`;
    params.push(Number(khoaId));
  }

  query += " ORDER BY c.id DESC";

  const [rows] = await connection.execute(query, params);
  return rows;
};

const setKhoaApproval = async (connection, id, khoaDuyet, vienNcDuyetWhenReset = null) => {
  if (vienNcDuyetWhenReset === null) {
    const [result] = await connection.execute(
      `UPDATE ${TABLE} SET khoa_duyet = ? WHERE id = ?`,
      [khoaDuyet, id]
    );
    return result.affectedRows;
  }

  const [result] = await connection.execute(
    `UPDATE ${TABLE} SET khoa_duyet = ?, vien_nc_duyet = ? WHERE id = ?`,
    [khoaDuyet, vienNcDuyetWhenReset, id]
  );
  return result.affectedRows;
};

const setVienApproval = async (connection, id, vienNcDuyet, khoaDuyetWhenReset = null) => {
  if (khoaDuyetWhenReset === null) {
    const [result] = await connection.execute(
      `UPDATE ${TABLE} SET vien_nc_duyet = ? WHERE id = ?`,
      [vienNcDuyet, id]
    );
    return result.affectedRows;
  }

  const [result] = await connection.execute(
    `UPDATE ${TABLE} SET vien_nc_duyet = ?, khoa_duyet = ? WHERE id = ?`,
    [vienNcDuyet, khoaDuyetWhenReset, id]
  );
  return result.affectedRows;
};

const bulkUpdateApprovals = async (connection, updates) => {
  if (!Array.isArray(updates) || updates.length === 0) {
    return 0;
  }

  // --- BUG #14 fix: CASE WHEN thay vì N round-trips ---
  // Tách riêng khoa_duyet và vien_nc_duyet thành 2 batch update
  const escape = (val) => connection.escape(val);

  const khoaUpdates = updates.filter((u) => u.khoaDuyet !== undefined);
  const vienUpdates = updates.filter((u) => u.vienNcDuyet !== undefined);

  let totalAffected = 0;

  // Batch update khoa_duyet
  if (khoaUpdates.length > 0) {
    const cases = khoaUpdates
      .map((u) => `WHEN ${Number(u.id)} THEN ${Number(u.khoaDuyet)}`)
      .join(' ');
    const ids = khoaUpdates.map((u) => Number(u.id)).join(',');
    const [result] = await connection.query(
      `UPDATE ${TABLE} SET khoa_duyet = CASE id ${cases} END WHERE id IN (${ids})`,
      []
    );
    totalAffected += result.affectedRows;
  }

  // Batch update vien_nc_duyet
  if (vienUpdates.length > 0) {
    const cases = vienUpdates
      .map((u) => `WHEN ${Number(u.id)} THEN ${Number(u.vienNcDuyet)}`)
      .join(' ');
    const ids = vienUpdates.map((u) => Number(u.id)).join(',');
    const [result] = await connection.query(
      `UPDATE ${TABLE} SET vien_nc_duyet = CASE id ${cases} END WHERE id IN (${ids})`,
      []
    );
    totalAffected += result.affectedRows;
  }

  return totalAffected;
};

const checkDuplicateMaSo = async (connection, maSo, loaiNckh, namHoc, excludeId = null) => {
  if (!maSo) return false;
  
  let query = `
    SELECT id 
    FROM ${TABLE} 
    WHERE ma_so = ? AND loai_nckh = ? AND nam_hoc = ?
  `;
  const params = [maSo, loaiNckh, namHoc];

  if (excludeId) {
    query += " AND id != ?";
    params.push(excludeId);
  }

  query += " LIMIT 1";

  const [rows] = await connection.execute(query, params);
  return rows.length > 0;
};

module.exports = {
  insert,
  updateById,
  deleteById,
  findById,
  list,
  listByType,
  listUnified,
  setKhoaApproval,
  setVienApproval,
  bulkUpdateApprovals,
  checkDuplicateMaSo,
};
