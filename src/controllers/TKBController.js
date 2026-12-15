const createPoolConnection = require("../config/databasePool");
const pool = require("../config/Pool");
const ExcelJS = require("exceljs");

const tkbServices = require("../services/tkbServices");
const QcTkbFactory = require("../services/qcTkb/QcTkbFactory");
const {
  getHeDaoTaoNameMap,
  resolveHeDaoTaoName,
} = require("../helpers/heDaoTaoHelper");
const {
  loadLecturerMaps,
  validateAndClassifyLecturer,
} = require("../helpers/tkbLecturerHelper");

function attachLecturerValidation(row, lecturerMaps) {
  const validation = validateAndClassifyLecturer(row.lecturer, lecturerMaps);
  return {
    ...row,
    lecturer_valid: validation.valid,
    lecturer_status: validation.status,
    lecturer_severity: validation.severity,
    lecturer_warning: validation.warning,
    lecturer_type: validation.lecturerType,
  };
}

const getImportTKBSite = async (req, res) => {
  res.render("tkb.themTKB.ejs");
};

const getTKBChinhThucSite = async (req, res) => {
  res.render("tkb.thoiKhoaBieuChinhThuc.ejs");
};

const getDataTKBChinhThuc = async (req, res) => {
  const { Khoa, Dot, Ki, Nam, HeDaoTao } = req.body;
  let connection;

  const baseSelect = `
    SELECT 
      id,
      course_id,
      course_name,
      major,
      lecturer,
      start_date,
      end_date,
      ll_total,
      student_quantity,
      student_bonus,
      bonus_time,
      qc,
      dot,
      ki_hoc,
      nam_hoc,
      note,
      he_dao_tao
    FROM course_schedule_details
  `;

  try {
    connection = await createPoolConnection();
    let query = "";
    let queryParams = [];

    if (Khoa === "ALL") {
      query = `${baseSelect} 
        WHERE dot = ? AND ki_hoc = ? AND nam_hoc = ?`;
      queryParams = [Dot, Ki, Nam];

    } else if (Khoa === "Khac") {
      const [khoaArray] = await connection.query(
        `SELECT MaPhongBan FROM phongban WHERE isKhoa = 1`
      );
      const khoaList = khoaArray.map(row => row.MaPhongBan);

      query = `${baseSelect} 
        WHERE dot = ? AND ki_hoc = ? AND nam_hoc = ?
          AND major NOT IN (${khoaList.map(() => "?").join(", ")})`;
      queryParams = [Dot, Ki, Nam, ...khoaList];

    } else {
      query = `${baseSelect} 
        WHERE major = ? AND dot = ? AND ki_hoc = ? AND nam_hoc = ?`;
      queryParams = [Khoa, Dot, Ki, Nam];
    }

    // Thêm filter hệ đào tạo nếu không phải ALL
    if (HeDaoTao && HeDaoTao !== "ALL") {
      query += ` AND he_dao_tao = ?`;
      queryParams.push(HeDaoTao);
    }

    const [[results], lecturerMaps] = await Promise.all([
      connection.execute(query, queryParams),
      loadLecturerMaps(connection),
    ]);

    const enrichedResults = results.map((row) =>
      attachLecturerValidation(row, lecturerMaps)
    );
    res.json(enrichedResults);

  } catch (error) {
    console.error("Lỗi trong hàm getDataTKBChinhThuc:", error);
    res.status(500).json({ message: "Không thể truy xuất dữ liệu từ cơ sở dữ liệu." });
  } finally {
    if (connection) connection.release();
  }
};

const getHeDaoTaoTexts = async (oldHeDaoTaoId, newHeDaoTaoId) => {
  try {
    const [[oldRow]] = await pool.query(
      'SELECT he_dao_tao FROM he_dao_tao WHERE id = ?',
      [oldHeDaoTaoId]
    );

    const [[newRow]] = await pool.query(
      'SELECT he_dao_tao FROM he_dao_tao WHERE id = ?',
      [newHeDaoTaoId]
    );

    return {
      oldHeDaoTao: oldRow?.he_dao_tao || "",
      newHeDaoTao: newRow?.he_dao_tao || ""
    };
  } catch (error) {
    console.error("Lỗi getHeDaoTaoTexts:", error);
    return { oldHeDaoTao: "", newHeDaoTao: "" };
  }
};


const getBonusTimeForHeDaoTao = async (
  oldHeDaoTaoId,
  newHeDaoTaoId,
  bonus_time
) => {

  const { oldHeDaoTao, newHeDaoTao } =
    await getHeDaoTaoTexts(oldHeDaoTaoId, newHeDaoTaoId);

  let tmp = 1;

  // 🔹 Xác định hệ số ngoài giờ cũ
  if (oldHeDaoTao.includes("ĐH") && bonus_time == 1.5) {
    tmp = 1.5;
  }

  if (oldHeDaoTao.includes("CH") && bonus_time == 2.25) {
    tmp = 1.5;
  }

  if (oldHeDaoTao.includes("NCS") && bonus_time == 3) {
    tmp = 1.5;
  }

  // 🔹 Tính lại theo hệ đào tạo mới
  if (newHeDaoTao.includes("ĐH")) return 1 * tmp;
  if (newHeDaoTao.includes("CH")) return 1.5 * tmp;
  if (newHeDaoTao.includes("NCS")) return 2.0 * tmp;

  return bonus_time; // fallback
};


const updateRowTKB = async (req, res) => {
  let { id, field, value, oldValue, data } = req.body;

  let connection;

  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool

    if (field === "student_quantity") {
      let student_bonus = 0;

      // 🛠 Kiểm tra giá trị nhập vào có phải số không
      if (isNaN(value) || value < 0) {
        return res
          .status(400)
          .json({ message: "Số lượng sinh viên không hợp lệ." });
      }

      const bonusRules = await tkbServices.getBonusRules();

      student_bonus = tkbServices.calculateStudentBonus(value, bonusRules);

      const qc = QcTkbFactory.calculate({
        ll: data.ll_total,
        heSoLopDong: student_bonus,
        heSoT7CN: data.bonus_time,
      }).canonical;

      const updateQuery = `
        UPDATE course_schedule_details 
        SET student_quantity = ?, student_bonus = ?, qc = ? 
        WHERE id = ?`;
      const updateValues = [value, student_bonus, qc, id];

      await connection.query(updateQuery, updateValues);
    } else if (field === "bonus_time") {
      value = parseFloat(value.replace(",", "."));

      if (isNaN(value) || value < 0) {
        return res.status(400).json({ message: "Hệ số ngoài giờ không hợp lệ" });
      }

      const qc = QcTkbFactory.calculate({
        ll: data.ll_total,
        heSoLopDong: data.student_bonus,
        heSoT7CN: value,
      }).canonical;

      const updateQuery = `
        UPDATE course_schedule_details 
        SET bonus_time = ?, qc = ? 
        WHERE id = ?`;
      const updateValues = [value, qc, id];

      await connection.query(updateQuery, updateValues);
    } else if (field === "ll_total") {
      value = parseFloat(value.replace(",", "."));

      if (isNaN(value) || value < 0) {
        return res
          .status(400)
          .json({ message: "Số tiết lên lớp không hợp lệ" });
      }

      const qc = QcTkbFactory.calculate({
        ll: value,
        heSoLopDong: data.student_bonus,
        heSoT7CN: data.bonus_time,
      }).canonical;

      const updateQuery = `
        UPDATE course_schedule_details 
        SET ll_total = ?, qc = ? 
        WHERE id = ?`;
      const updateValues = [value, qc, id];

      await connection.query(updateQuery, updateValues);
    } else if (field === "qc") {
      try {
        value = QcTkbFactory.normalize(value);
      } catch (error) {
        return res
          .status(400)
          .json({ message: "Số tiết quy chuẩn không hợp lệ" });
      }

      const updateQuery = `
        UPDATE course_schedule_details SET qc = ? 
        WHERE id = ?`;
      const updateValues = [value, id];

      await connection.query(updateQuery, updateValues);
    } else if (field === "he_dao_tao") {

      data.bonus_time = await getBonusTimeForHeDaoTao(oldValue, value, data.bonus_time);

      const qc = QcTkbFactory.calculate({
        ll: data.ll_total,
        heSoLopDong: data.student_bonus,
        heSoT7CN: data.bonus_time,
      }).canonical;

      const updateQuery = `
        UPDATE course_schedule_details 
        SET he_dao_tao = ?, bonus_time = ?, qc = ? 
        WHERE id = ?`;
      const updateValues = [value, data.bonus_time, qc, id];

      await connection.query(updateQuery, updateValues);
    }
    else if (field === "note") {

      if (typeof value !== "string") {
        return res.status(400).json({ message: "Ghi chú không hợp lệ" });
      }

      const updateQuery = `
        UPDATE course_schedule_details 
        SET note = ?
        WHERE id = ?`;

      const updateValues = [value, id];

      await connection.query(updateQuery, updateValues);
    }
    else {
      if (field === "start_date" || field === "end_date") {
        value = formatDateForDB(value);
      }

      const updateQuery = `UPDATE course_schedule_details SET ${field} = ? WHERE id = ?`;
      const updateValues = [value, id];

      await connection.query(updateQuery, updateValues);
    }

    // 🛠 Lấy lại dữ liệu sau khi cập nhật
    const [[updatedRow], lecturerMaps] = await Promise.all([
      connection.query(
        `SELECT
          id,
          course_id,
          course_name,
          major,
          lecturer,
          start_date,
          end_date,
          ll_code,
          ll_total,
          student_quantity,
          student_bonus,
          bonus_time,
          qc,
          dot,
          ki_hoc,
          nam_hoc,
          note,
          he_dao_tao
        FROM course_schedule_details 
          WHERE id = ?`,
        [id]
      ),
      loadLecturerMaps(connection),
    ]);

    const enrichedRow = updatedRow[0]
      ? attachLecturerValidation(updatedRow[0], lecturerMaps)
      : null;

    return res.json(enrichedRow); // ✅ Trả về toàn bộ dòng mới cập nhật kèm trạng thái kiểm tra GV
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY" || error.errno === 1062) {
      return res.status(409).json({ message: "Dữ liệu cập nhật bị trùng lặp với một bản ghi đã tồn tại trong bảng thời khóa biểu." });
    }
    console.error("Lỗi khi cập nhật dòng dữ liệu:", error);
    return res
      .status(500)
      .json({ message: "Đã xảy ra lỗi khi cập nhật dữ liệu." });
  } finally {
    if (connection) connection.release(); // Giải phóng kết nối
  }
};

function formatDateForDB(dateStr) {
  if (!dateStr) return null; // Trả về null nếu không có giá trị

  const parts = dateStr.split("/"); // Tách ngày, tháng, năm

  if (parts.length === 3) {
    const day = parts[0].padStart(2, "0"); // Lấy ngày
    const month = parts[1].padStart(2, "0"); // Lấy tháng
    const year = parts[2]; // Lấy năm

    return `${year}-${month}-${day}`; // Trả về định dạng yyyy-mm-dd
  }

  return null; // Trả về null nếu sai định dạng
}

// hàm xóa 1 dòng
const deleteRow = async (req, res) => {
  const { id } = req.query; // Lấy ID từ URL

  let connection;

  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool

    // Kiểm tra xem id có hợp lệ không
    if (!id) {
      return res.status(400).json({ message: "ID không hợp lệ." });
    }

    // Chuẩn bị truy vấn DELETE
    const deleteQuery = `DELETE FROM course_schedule_details WHERE id = ?`;

    // Thực thi truy vấn
    await connection.query(deleteQuery, [id]);

    // Trả về phản hồi thành công
    return res.json({ message: "Dòng dữ liệu đã được xóa thành công." });
  } catch (error) {
    console.error("Lỗi khi xóa dòng dữ liệu:", error);
    return res.status(500).json({ message: "Đã xảy ra lỗi khi xóa dữ liệu." });
  } finally {
    if (connection) connection.release(); // Giải phóng kết nối
  }
};

const themTKBVaoQCDK = async (req, res) => {
  const { major, dot, ki_hoc, nam_hoc } = req.body;

  let connection,
    maPhongBanFalse = [],
    tkbData = [];

  try {
    // Lấy kết nối từ createPoolConnection
    connection = await createPoolConnection();

    // Lấy dữ liệu bên bảng course_schedule_details
    let getDataTKBQuery = `
    SELECT
      id AS ID,
      major AS Khoa,
      ll_code AS SoTietCTDT,
      ll_total AS LL,
      student_quantity AS SoSinhVien,
      student_bonus AS HeSoLopDong,
      bonus_time AS HeSoT7CN,
      course_id AS MaBoMon,
      lecturer AS GiaoVien,
      credit_hours AS SoTinChi,
      course_name AS LopHocPhan,
      course_code AS MaHocPhan,
      start_date AS NgayBatDau,
      end_date AS NgayKetThuc,
      qc AS QuyChuan,
      he_dao_tao AS HeDaoTao
    FROM course_schedule_details
    WHERE dot = ? and ki_hoc = ? and nam_hoc = ? and da_luu = 0
  `;

    const getDataTKBParams = [dot, ki_hoc, nam_hoc];

    if (major !== "ALL") {
      getDataTKBQuery += " and major = ?";
      getDataTKBParams.push(major);
    }

    const [results] = await connection.query(getDataTKBQuery, getDataTKBParams);
    tkbData = results;

    // Nếu không có dữ liệu thì không cần insert
    if (tkbData.length === 0) {
      return res
        .status(200)
        .json({ success: true, message: "Không có dữ liệu hợp lệ để chèn" });
    }

    let insertValues = [];

    if (major === "ALL") {
      // Nếu Khoa === "ALL", chỉ lấy MaBoMon thuộc các phòng ban hợp lệ
      const [MaPhongBanList] = await connection.query(
        `SELECT MaPhongBan FROM phongban WHERE isKhoa = 1`
      );

      const validMaPhongBanSet = new Set(
        MaPhongBanList.map((row) => row.MaPhongBan)
      );

      // Lọc dữ liệu hợp lệ & lưu các mã phòng ban không hợp lệ
      tkbData.forEach((row) => {
        if (validMaPhongBanSet.has(row.Khoa)) {
          insertValues.push([
            row.Khoa,
            dot,
            ki_hoc,
            nam_hoc,
            row.SoTietCTDT,
            row.LL,
            row.SoSinhVien,
            row.HeSoLopDong,
            row.HeSoT7CN,
            row.MaBoMon,
            row.GiaoVien,
            row.SoTinChi,
            row.LopHocPhan,
            row.MaHocPhan,
            row.NgayBatDau || null,
            row.NgayKetThuc || null,
            row.QuyChuan,
            row.HeDaoTao || null,
          ]);
        } else {
          maPhongBanFalse.push(row.ID);
        }
      });
    } else {
      // Chuyển dữ liệu về dạng mảng 2D cho MySQL
      insertValues = tkbData.map((row) => [
        row.Khoa, // major
        dot, // dot
        ki_hoc, // ki
        nam_hoc, // nam
        row.SoTietCTDT, // ll_code
        row.LL, // ll_total
        row.SoSinhVien, // student_quantity
        row.HeSoLopDong, // student_bonus
        row.HeSoT7CN, // bonus_time
        row.MaBoMon, // course_id
        row.GiaoVien, // lecturer
        row.SoTinChi, // credit_hours
        row.LopHocPhan, // course_name
        row.MaHocPhan, // course_code
        row.NgayBatDau || null, // start_date
        row.NgayKetThuc || null, // end_date
        row.QuyChuan, // bonus_total
        row.HeDaoTao || null, // he_dao_tao
      ]);
    }

    // Nếu không có dữ liệu hợp lệ sau khi lọc, dừng lại
    if (insertValues.length === 0) {
      return res
        .status(200)
        .json({ success: true, message: "Không có dữ liệu hợp lệ để chèn" });
    }

    // Câu lệnh INSERT
    const insertQuery = `
      INSERT INTO tam (Khoa, dot, ki, nam, SoTietCTDT, LL, SoSinhVien, HeSoLopDong, HeSoT7CN, MaBoMon, 
      GiaoVien, SoTinChi, LopHocPhan, MaHocPhan, NgayBatDau, NgayKetThuc, QuyChuan, he_dao_tao) 
      VALUES ?
    `;

    // Thực hiện INSERT
    await connection.query(insertQuery, [insertValues]);

    // Cập nhật trường da_luu = 1 cho những dòng đã được lưu
    let updateQuery = `UPDATE course_schedule_details 
      SET da_luu = 1 
      WHERE dot = ? and ki_hoc = ? and nam_hoc = ?
    `;
    const updateValues = [dot, ki_hoc, nam_hoc];

    // Nếu lưu all
    if (major === "ALL") {

      // Nếu có khoa không trùng với csdl
      if (maPhongBanFalse.length != 0) {
        const idsToExclude = maPhongBanFalse.join(", ");
        updateQuery += ` AND id NOT IN (${idsToExclude})`;

        await connection.query(updateQuery, updateValues);

        return res.status(200).json({
          status: "warning",
          message: "Thêm dữ liệu thành công nhưng Những dòng không trùng khoa với CSDL sẽ không được chuyển",
        });

      }
    } else {
      updateQuery += " AND major = ?";
      updateValues.push(major);
    }

    await connection.query(updateQuery, updateValues);

    // // ✅ Thêm xử lý cập nhật trạng thái thẻ năm học (tương tự ban hành)
    // try {
    //   // Đặt tất cả trạng thái về 0
    //   await connection.query(`UPDATE namhoc SET trangthai = ?`, [0]);
    //   await connection.query(`UPDATE ki SET trangthai = ?`, [0]);
    //   await connection.query(`UPDATE dot SET trangthai = ?`, [0]);

    //   // Chỉ kích hoạt năm/kỳ/đợt được chọn
    //   await connection.query(`UPDATE namhoc SET trangthai = ? WHERE NamHoc = ?`, [1, nam_hoc]);
    //   await connection.query(`UPDATE ki SET trangthai = ? WHERE value = ?`, [1, ki_hoc]);
    //   await connection.query(`UPDATE dot SET trangthai = ? WHERE value = ?`, [1, dot]);

    //   console.log(`✅ Đã cập nhật trạng thái: Năm ${nam_hoc}, Kỳ ${ki_hoc}, Đợt ${dot}`);
    // } catch (statusError) {
    //   console.error("⚠️ Lỗi cập nhật trạng thái thẻ năm học:", statusError);
    //   // Không throw error để không làm gián đoạn quy trình chính
    // }

    return res.status(201).json({
      status: "success",
      message: "Thêm dữ liệu vào quy chuẩn dự kiến thành công"
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY" || error.errno === 1062) {
      const dupMatch = error.message.match(/Duplicate entry '(.+)' for key '(.+)'/);
      const dupValue = dupMatch ? dupMatch[1] : "không xác định";
      const dupKey = dupMatch ? dupMatch[2] : "unknown_key";

      return res.status(409).json({
        success: false,
        message: `Dữ liệu bị trùng lặp trong bảng tạm. Giá trị "${dupValue}" trùng với khóa unique ("${dupKey}"). Vui lòng kiểm tra lại.`,
        errorCode: "DUPLICATE_ENTRY",
      });
    }

    console.error("Lỗi khi cập nhật dữ liệu:", error);
    res.status(500).json({
      status: "error",
      message: "Có lỗi xảy ra khi cập nhật dữ liệu"
    });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const addNewRowTKB = async (req, res) => {
  const data = req.body;

  // Ghép các thông tin kỳ học từ frontend
  const dot = data.dot;
  const ki_hoc = data.ki_hoc;
  const nam_hoc = data.nam_hoc;

  data.course_name = `Môn học mới ${Date.now()}`; // Tên lớp học phần mặc định, có thể thay đổi sau


  try {
    // Tạo câu truy vấn INSERT
    const insertQuery = `
      INSERT INTO course_schedule_details 
      (course_name, course_code, student_quantity, student_bonus, lecturer, major, ll_total, 
       bonus_time, ll_code, start_date, end_date, he_dao_tao, dot, ki_hoc, nam_hoc, qc) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    // Giá trị cần chèn vào database
    const insertValues = [
      data.course_name || `Môn học mới ${Date.now()}`,
      data.course_code || "",
      data.student_quantity || 0,
      data.student_bonus || 0,
      data.lecturer || "",
      data.major,
      data.ll_total || 0,
      data.bonus_time || 1,
      data.ll_code || 0,
      data.start_date || null,
      data.end_date || null,
      data.he_dao_tao || "Đại học (Đóng học phí)",
      dot,
      ki_hoc,
      nam_hoc,
      0,
    ];

    // Thực hiện chèn dữ liệu vào database
    const [result] = await pool.query(insertQuery, insertValues);
    const newId = result.insertId; // Lấy ID của dòng vừa thêm
    const lecturerMaps = await loadLecturerMaps(pool);
    const newRowData = attachLecturerValidation(
      { id: newId, ...req.body },
      lecturerMaps
    );

    // Trả về dữ liệu đầy đủ của dòng mới
    res.status(200).json({
      message: "Dòng đã được thêm thành công",
      data: newRowData, // Gửi lại dữ liệu đã thêm kèm trạng thái kiểm tra GV
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY" || error.errno === 1062) {
      return res.status(409).json({ error: "Lớp học phần bị trùng lặp với một bản ghi đã tồn tại." });
    }
    console.error("Lỗi thêm dữ liệu:", error);
    res.status(500).json({ error: "Có lỗi xảy ra khi thêm dữ liệu" });
  }
};

const deleteTKB = async (req, res) => {
  const { major, dot, ki_hoc, nam_hoc } = req.query;

  let connection;

  try {
    // Kết nối database từ pool
    connection = await createPoolConnection();

    let sql =
      "DELETE FROM course_schedule_details WHERE dot = ? and ki_hoc = ? and nam_hoc = ?";
    let params = [dot, ki_hoc, nam_hoc];

    if (major !== "ALL") {
      sql += " AND major = ?";
      params.push(major);
    }

    // Thực hiện xóa dữ liệu
    const [result] = await connection.query(sql, params);

    if (result.affectedRows === 0) {
      return res.status(200).json({ message: "Không có dữ liệu để xóa" });
    }

    res.status(200).json({ message: "Xóa thành công" });
  } catch (error) {
    console.error("Lỗi xóa dữ liệu:", error);
    res.status(500).json({ error: "Có lỗi xảy ra khi xóa dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

// Xuất file excel

const TKB_EXPORT_COLUMNS = [
  { header: "STT", minWidth: 7, maxWidth: 10, align: "center" },
  { header: "Số TC", minWidth: 8, maxWidth: 10, align: "center" },
  { header: "Lớp học phần", minWidth: 30, maxWidth: 55, align: "left" },
  { header: "Giáo viên", minWidth: 22, maxWidth: 38, align: "left" },
  { header: "Lên lớp", minWidth: 10, maxWidth: 12, align: "center" },
  { header: "Số SV", minWidth: 10, maxWidth: 12, align: "center" },
  { header: "Hệ số lớp đông", minWidth: 16, maxWidth: 18, align: "center" },
  {
    header: "Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ",
    minWidth: 24,
    maxWidth: 30,
    align: "center",
  },
  { header: "Ngày BĐ", minWidth: 14, maxWidth: 16, align: "center" },
  { header: "Ngày KT", minWidth: 14, maxWidth: 16, align: "center" },
  { header: "Hệ đào tạo", minWidth: 14, maxWidth: 32, align: "center" },
  { header: "QC", minWidth: 10, maxWidth: 14, align: "center" },
];

const THIN_BORDER = {
  top: { style: "thin" },
  left: { style: "thin" },
  bottom: { style: "thin" },
  right: { style: "thin" },
};

function sanitizeWorksheetName(name, usedNames) {
  const cleaned = String(name || "Sheet")
    .replace(/[:\\/?*\[\]]/g, "_")
    .trim() || "Sheet";

  let candidate = cleaned.slice(0, 31);
  let suffix = 2;
  while (usedNames.has(candidate)) {
    const suffixText = `_${suffix++}`;
    candidate = cleaned.slice(0, 31 - suffixText.length) + suffixText;
  }
  usedNames.add(candidate);
  return candidate;
}

function estimateWrappedLines(value, colWidth) {
  if (value === null || value === undefined || value === "") return 1;
  const effectiveWidth = Math.max(1, Math.floor((colWidth - 2) * 0.9));
  return String(value)
    .split(/\r?\n/)
    .reduce(
      (total, line) =>
        total + Math.max(1, Math.ceil(line.length / effectiveWidth)),
      0
    );
}

function mapRowToTkbExportValues(item, stt) {
  return [
    stt,
    item.credit_hours,
    item.course_name,
    item.lecturer,
    item.ll_total,
    item.student_quantity,
    item.student_bonus,
    item.bonus_time,
    formatDate(item.start_date),
    formatDate(item.end_date),
    item.he_dao_tao,
    item.qc,
  ];
}

async function fetchTkbExportSections(connection, { major, dot, ki_hoc, nam_hoc }) {
  let majors = [major];
  if (major === "ALL") {
    const [majorRows] = await connection.query(
      "SELECT DISTINCT major FROM course_schedule_details WHERE dot = ? and ki_hoc = ? and nam_hoc = ?",
      [dot, ki_hoc, nam_hoc]
    );
    majors = majorRows.map((row) => row.major);
  }

  if (majors.length === 0) {
    return [];
  }

  const heDaoTaoMap = await getHeDaoTaoNameMap(connection);

  const sections = [];
  for (const m of majors) {
    const query = `SELECT 
      id,
      credit_hours,
      course_name,
      lecturer,
      student_quantity,
      ll_total,
      bonus_time,
      student_bonus,
      start_date,
      end_date,
      he_dao_tao,
      qc 
      FROM course_schedule_details WHERE dot = ? and ki_hoc = ? and nam_hoc = ? AND major = ?`;
    const [rows] = await connection.query(query, [dot, ki_hoc, nam_hoc, m]);
    if (rows.length > 0) {
      sections.push({
        major: m,
        rows: rows.map((row) => ({
          ...row,
          he_dao_tao: resolveHeDaoTaoName(row.he_dao_tao, heDaoTaoMap),
        })),
      });
    }
  }
  return sections;
}

function addTkbWorksheet(
  workbook,
  { sheetName, title, sections, showSectionHeader }
) {
  const worksheet = workbook.addWorksheet(sheetName);
  const totalColumns = TKB_EXPORT_COLUMNS.length;

  // Dòng tiêu đề chính
  const titleRow = worksheet.addRow([title]);
  worksheet.mergeCells(titleRow.number, 1, titleRow.number, totalColumns);
  titleRow.height = 28;
  titleRow.getCell(1).font = {
    name: "Times New Roman",
    size: 14,
    bold: true,
  };
  titleRow.getCell(1).alignment = {
    horizontal: "center",
    vertical: "middle",
    wrapText: true,
  };

  // Dòng trống ngăn cách
  const spacerRow = worksheet.addRow([]);
  spacerRow.height = 10;

  // Dòng tiêu đề cột
  const headerRow = worksheet.addRow(TKB_EXPORT_COLUMNS.map((c) => c.header));
  headerRow.eachCell((cell) => {
    cell.font = { name: "Times New Roman", size: 11, bold: true };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE9EEF5" },
    };
    cell.border = THIN_BORDER;
  });

  // Theo dõi độ dài lớn nhất theo từng cột để auto-fit chiều rộng
  const maxContentLengths = TKB_EXPORT_COLUMNS.map((col) => col.minWidth);
  const trackedRows = [];
  let stt = 1;

  for (const section of sections) {
    if (showSectionHeader) {
      const sectionRow = worksheet.addRow([
        `Học phần thuộc khoa ${section.major}`,
      ]);
      worksheet.mergeCells(sectionRow.number, 1, sectionRow.number, totalColumns);
      sectionRow.height = 24;
      for (let col = 1; col <= totalColumns; col++) {
        const cell = sectionRow.getCell(col);
        cell.font = { name: "Times New Roman", size: 11, bold: true };
        cell.alignment = {
          horizontal: "left",
          vertical: "middle",
          wrapText: true,
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF5F5F5" },
        };
        cell.border = THIN_BORDER;
      }
    }

    for (const item of section.rows) {
      const rowValues = mapRowToTkbExportValues(item, stt++);
      const dataRow = worksheet.addRow(rowValues);

      rowValues.forEach((val, colIdx) => {
        const colConfig = TKB_EXPORT_COLUMNS[colIdx];
        const lineLen =
          val === null || val === undefined
            ? 0
            : String(val)
                .split(/\r?\n/)
                .reduce((max, line) => Math.max(max, line.length), 0);
        if (lineLen + 4 > maxContentLengths[colIdx]) {
          maxContentLengths[colIdx] = lineLen + 4;
        }

        const cell = dataRow.getCell(colIdx + 1);
        cell.font = { name: "Times New Roman", size: 11 };
        cell.alignment = {
          horizontal: colConfig.align,
          vertical: "middle",
          wrapText: true,
        };
        cell.border = THIN_BORDER;
      });

      trackedRows.push({ row: dataRow, values: rowValues });
    }
  }

  // Áp dụng độ rộng cột nằm trong [minWidth, maxWidth]
  const colWidths = TKB_EXPORT_COLUMNS.map((col, idx) => {
    const width = Math.min(
      col.maxWidth,
      Math.max(col.minWidth, maxContentLengths[idx])
    );
    worksheet.getColumn(idx + 1).width = width;
    return width;
  });

  // Tính chiều cao hàng dựa trên số dòng khi wrapText để không bị che/cắt chữ
  const headerMaxLines = TKB_EXPORT_COLUMNS.reduce(
    (max, col, idx) =>
      Math.max(max, estimateWrappedLines(col.header, colWidths[idx])),
    1
  );
  headerRow.height = Math.max(30, headerMaxLines * 17 + 8);

  for (const { row, values } of trackedRows) {
    const maxLines = values.reduce(
      (max, val, idx) =>
        Math.max(max, estimateWrappedLines(val, colWidths[idx])),
      1
    );
    row.height = Math.max(22, maxLines * 17 + 6);
  }
}

async function sendWorkbookResponse(res, workbook, fileName) {
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.send(buffer);
}

const exportMultipleWorksheets = async (req, res) => {
  const { major, dot, ki_hoc, nam_hoc } = req.query;
  let connection;

  try {
    connection = await createPoolConnection();
    const sections = await fetchTkbExportSections(connection, {
      major,
      dot,
      ki_hoc,
      nam_hoc,
    });

    const workbook = new ExcelJS.Workbook();
    const usedSheetNames = new Set();

    if (sections.length === 0) {
      addTkbWorksheet(workbook, {
        sheetName: "TKB",
        title: "BẢNG THỐNG KÊ KHỐI LƯỢNG GIẢNG DẠY",
        sections: [],
        showSectionHeader: false,
      });
    } else {
      for (const section of sections) {
        addTkbWorksheet(workbook, {
          sheetName: sanitizeWorksheetName(section.major, usedSheetNames),
          title: `BẢNG THỐNG KÊ KHỐI LƯỢNG GIẢNG DẠY - ${section.major}`,
          sections: [section],
          showSectionHeader: false,
        });
      }
    }

    const fileName = `TKB_${dot}_${ki_hoc}_${nam_hoc}.xlsx`;
    await sendWorkbookResponse(res, workbook, fileName);
  } catch (error) {
    console.error("Lỗi xuất file Excel:", error);
    res.status(500).json({ error: "Lỗi server khi xuất file Excel" });
  } finally {
    if (connection) connection.release();
  }
};

const exportSingleWorksheets = async (req, res) => {
  const { major, dot, ki_hoc, nam_hoc } = req.query;
  let connection;

  try {
    connection = await createPoolConnection();
    const sections = await fetchTkbExportSections(connection, {
      major,
      dot,
      ki_hoc,
      nam_hoc,
    });

    const workbook = new ExcelJS.Workbook();
    addTkbWorksheet(workbook, {
      sheetName: "TKB",
      title: "BẢNG THỐNG KÊ KHỐI LƯỢNG GIẢNG DẠY",
      sections,
      showSectionHeader: true,
    });

    const fileName = `TKB_${dot}_${ki_hoc}_${nam_hoc}.xlsx`;
    await sendWorkbookResponse(res, workbook, fileName);
  } catch (error) {
    console.error("Lỗi xuất file Excel:", error);
    res.status(500).json({ error: "Lỗi server khi xuất file Excel" });
  } finally {
    if (connection) connection.release();
  }
};

function formatDate(date) {
  if (!date) return "";
  const d = new Date(date);
  if (isNaN(d)) return date; // nếu không phải ngày hợp lệ thì trả raw

  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();

  return `${day}/${month}/${year}`;
}


const checkDataTKBExist = async (req, res) => {
  const { dot, ki, nam } = req.body;

  let connection;

  try {
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Câu truy vấn kiểm tra sự tồn tại của giá trị Khoa trong bảng
    const queryCheck = `SELECT MAX(tt) AS last_tt FROM room_timetable WHERE dot = ? AND ki_hoc = ? AND nam_hoc = ?;`;

    // Thực hiện truy vấn
    const [results] = await connection.query(queryCheck, [dot, ki, nam]);

    // Kết quả trả về từ cơ sở dữ liệu
    const lastTTValue = results[0].last_tt; // Lấy giá trị lớn nhất của tt

    const exist = lastTTValue != null; // True nếu tồn tại, False nếu không tồn tại

    if (exist) {
      return res.status(200).json({
        message: "Dữ liệu đã tồn tại trong cơ sở dữ liệu",
        exists: true,
        lastTTValue: lastTTValue,
      });
    } else {
      return res.status(200).json({
        message: "Dữ liệu không tồn tại trong cơ sở dữ liệu",
        exists: false,
        lastTTValue: 0, // Trả về -1 nếu không tồn tại
      });
    }
  } catch (err) {
    console.error("Lỗi khi kiểm tra file import:", err);
    return res.status(500).json({ error: "Lỗi kiểm tra cơ sở dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const getKhoaList = async (req, res) => {
  let connection;
  try {
    connection = await createPoolConnection();
    const query = "SELECT MaPhongBan FROM phongban where isKhoa = 1";
    const [result] = await connection.query(query);
    res.json({
      success: true,
      MaPhongBan: result,
    });
  } catch (error) {
    console.error("Lỗi: ", error);
    res.status(500).send("Đã có lỗi xảy ra");
  } finally {
    if (connection) connection.release(); // Đảm bảo giải phóng kết nối
  }
};

const checkDataQCDK = async (req, res) => {
  const { major, dot, ki_hoc, nam_hoc } = req.query;

  let connection;

  try {
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Câu truy vấn kiểm tra sự tồn tại của giá trị Khoa trong bảng
    const queryCheck = `SELECT EXISTS(SELECT 1 FROM tam WHERE Khoa = ? AND Dot = ? AND Ki = ? AND Nam = ?) AS exist;`;

    // Thực hiện truy vấn
    const [results] = await connection.query(queryCheck, [major, dot, ki_hoc, nam_hoc]);

    // Kết quả trả về từ cơ sở dữ liệu
    const exist = results[0].exist === 1; // True nếu tồn tại, False nếu không tồn tại

    // Lấy dữ liệu bên bảng course_schedule_details
    let getDataTKBQuery = `
        SELECT
          id AS ID,
          major AS Khoa,
          ll_code AS SoTietCTDT,
          ll_total AS LL,
          student_quantity AS SoSinhVien,
          student_bonus AS HeSoLopDong,
          bonus_time AS HeSoT7CN,
          course_id AS MaBoMon,
          lecturer AS GiaoVien,
          credit_hours AS SoTinChi,
          course_name AS LopHocPhan,
          course_code AS MaHocPhan,
          start_date AS NgayBatDau,
          end_date AS NgayKetThuc,
          qc AS QuyChuan
        FROM course_schedule_details
        WHERE dot = ? and ki_hoc = ? and nam_hoc = ? AND da_luu != 1
      `;

    const getDataTKBParams = [dot, ki_hoc, nam_hoc];

    if (major !== "ALL") {
      getDataTKBQuery += " AND major = ?";
      getDataTKBParams.push(major);
    }

    const [tkbData] = await connection.query(getDataTKBQuery, getDataTKBParams);

    // Nếu không có dữ liệu thì không cần insert
    if (tkbData.length === 0) {
      return res.status(200).json({
        message: "Không có dữ liệu hợp lệ để chèn",
        exist: true,
        valid: false,
      });
    }

    if (exist) {
      return res.status(200).json({
        message: "Dữ liệu đã tồn tại trong cơ sở dữ liệu",
        exists: true,
        valid: true,
      });
    } else {
      return res.status(200).json({
        message: "Dữ liệu không tồn tại trong cơ sở dữ liệu",
        exists: false,
        valid: true,
      });
    }
  } catch (err) {
    console.error("Lỗi khi kiểm tra file import:", err);
    return res.status(500).json({ error: "Lỗi kiểm tra cơ sở dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

// Xuất các hàm để sử dụng trong router
module.exports = {
  getImportTKBSite,
  getTKBChinhThucSite,
  getDataTKBChinhThuc,
  updateRowTKB,
  deleteRow,
  themTKBVaoQCDK,
  addNewRowTKB,
  deleteTKB,
  exportMultipleWorksheets,
  exportSingleWorksheets,
  checkDataTKBExist,
  getKhoaList,
  checkDataQCDK,
};
