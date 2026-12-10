const XLSX = require("xlsx");
const fs = require("fs");
require("dotenv").config();
const path = require("path");
const createPoolConnection = require("../config/databasePool");
const pool = require("../config/Pool");
const QcTkbFactory = require("../services/qcTkb/QcTkbFactory");
const { json, query } = require("express");
const { isNull } = require("util");
const mammoth = require("mammoth");
const JSZip = require("jszip");
const pdf = require("pdf-parse");
const fsp = fs.promises;

// Hàm kiểm tra một row có được merge từ cột đầu tiên đến cột cuối cùng hay không
// kiểm tra row chứa dòng chia Khoa
function isRowMerged(sheet, rowIndex, totalColumns) {
  const merges = sheet["!merges"] || [];
  return merges.some((range) => {
    return (
      range.s.r === rowIndex &&
      range.e.r === rowIndex &&
      range.s.c === 0 &&
      range.e.c === totalColumns - 1
    );
  });
}

// Reverse mapping từ titleMap (tiếng Việt -> key database) để map dữ liệu từ file Excel xuất ra
const reverseTitleMap = {
  "STT": "STT", // Bỏ qua khi import
  "Số TC": "Số TC",
  "Lớp học phần": "Lớp học phần",
  "Giảng viên theo TKB": "Giáo Viên",
  "Ngày bắt đầu": "Ngày bắt đầu",
  "Ngày kết thúc": "Ngày kết thúc",
  "Số tiết lên lớp": "Số tiết lên lớp được tính QC",
  "Số SV": "Số SV",
  "Số tiết theo CTĐT": "Số tiết theo CTĐT",
  "Hệ số lớp đông": "Hệ số lớp đông",
  "Hệ số lên lớp ngoài giờ": "Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ",
  "QC": "QC",
  "Hệ đào tạo": "Hệ đào tạo",
  "Ghi chú": "Ghi chú",
};

async function convertExcelToJSON(optsOrPath) {
  const opts = (typeof optsOrPath === 'string')
    ? { filePath: optsOrPath }
    : (optsOrPath || {});
  const { buffer, filePath } = opts;

  try {
    let workbook;
    let absToRead;

    if (buffer && buffer.length) {
      // Đọc từ buffer (memoryStorage)
      workbook = XLSX.read(buffer, { type: 'buffer' });
    } else if (filePath) {
      // Chuẩn hóa path tuyệt đối
      const absGiven = path.isAbsolute(filePath) ? filePath : path.resolve(filePath);
      absToRead = absGiven;

      // Nếu không tồn tại, thử biến thể /src/uploads/ (Linux) hoặc \src\uploads\ (Windows)
      try {
        await fsp.access(absToRead, fs.constants.R_OK);
      } catch {
        const alt = absGiven.replace(
          new RegExp(`\\${path.sep}uploads\\${path.sep}`),
          `${path.sep}src${path.sep}uploads${path.sep}`
        );
        await fsp.access(alt, fs.constants.R_OK);
        absToRead = alt;
      }

      workbook = XLSX.readFile(absToRead);
    } else {
      throw new Error('No buffer or filePath provided');
    }

    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
    if (!rows.length) throw new Error('File Excel rỗng!');

    const headerRowIndex = rows.findIndex((row) => String(row?.[0] ?? '').trim() === 'STT');
    if (headerRowIndex === -1) {
      throw new Error('Không tìm thấy dòng tiêu đề chứa STT, Số TC, Lớp học phần.');
    }

    const header = rows[headerRowIndex];
    const totalColumns = header.length;
    const dataRows = rows.slice(headerRowIndex + 1);

    const jsonObjects = [];
    const specialSubstring = 'Các học phần thuộc Khoa';
    let currentKhoa = '';

    dataRows.forEach((row, i) => {
      const actualRowIndex = headerRowIndex + 1 + i;
      const merged = (typeof isRowMerged === 'function')
        ? isRowMerged(sheet, actualRowIndex, totalColumns)
        : false;

      if (merged) {
        const cellValue = (row?.[0] ?? '').toString();
        const match = cellValue.match(/Khoa\s*(\S+)/i);
        if (match?.[1]) currentKhoa = match[1].trim();
        return;
      }

      const obj = {};
      header.forEach((colName, idx) => {
        const cleanKey = String(colName ?? '').replace(/[\r\n]+/g, '').trim();
        let value = row?.[idx] ?? '';
        if (typeof value === 'string') value = value.replace(/[\r\n]+/g, '').trim();

        // Map từ tên cột tiếng Việt sang key database (nếu có trong reverseTitleMap)
        const mappedKey = reverseTitleMap[cleanKey] || cleanKey;

        // Bỏ qua cột STT khi import
        if (mappedKey !== 'STT') {
          obj[mappedKey] = value;
        }
      });

      obj['Khoa'] = String(currentKhoa ?? '').replace(/[\r\n]+/g, '');

      const emptyCount = Object.values(obj).reduce(
        (acc, v) => acc + (v === '' || v == null ? 1 : 0), 0
      );

      const containsSpecial =
        Object.keys(obj).some((k) => k.includes(specialSubstring)) ||
        Object.values(obj).some((v) => typeof v === 'string' && v.includes(specialSubstring));

      if (emptyCount > 6 && !containsSpecial) return;

      jsonObjects.push(obj);
    });

    // ✅ Xoá file sau khi xử lý (chỉ khi có filePath)
    if (absToRead) {
      fsp.unlink(absToRead).catch(() => { });
    }

    return jsonObjects;
  } catch (err) {
    throw new Error('Cannot read file!: ' + (err?.message || String(err)));
  }
}

// Hàm xử lí mảng chuỗi dữ liệu của các lớp thành mảng các đối tượng
const parseDataToObjects = (lines) => {
  console.log("Start func parseDataToObjects");
  const result = []; // Khởi tạo mảng kết quả để chứa các đối tượng
  let currentKhoa = "";
  let nextKhoa = "";
  lines.forEach((line, index) => {
    let currentItem = {}; // Khởi tạo đối tượng mới cho mỗi dòng

    // Lấy Khoa nếu như có dòng Khoa trong file, nếu không có thì phải chọn ở combobox
    line = line.trim(); // Loại bỏ khoảng trắng thừa ở đầu và cuối dòng
    if (line.toLowerCase().includes("khác")) {
      nextKhoa = "Khác"; // Nếu chứa "học phần khác", gán Khoa là "Khác"
      if (index == 0) {
        currentKhoa = nextKhoa;
      }
    } else if (line.includes("Trung tâm thực hành")) {
      nextKhoa = "Trung tâm thực hành"; // Nếu chứa "Trung tâm thực hành", gán Khoa là "Trung tâm thực hành"
      if (index == 0) {
        currentKhoa = nextKhoa;
      }
    } else if (line.includes("học phần thuộc Khoa")) {
      // console.log(line);
      const khoaMatch = line.match(
        /Các học phần thuộc Khoa\s+(.+?)(?=\s*STT|$)/
      );
      nextKhoa = khoaMatch[1].trim().replace(/\d+/g, ""); // Lấy tên Khoa từ dòng kiểm tra
      if (index == 0) {
        currentKhoa = nextKhoa;
      }
    }

    // Kiểm tra xem dòng có bắt đầu bằng một số theo định dạng "Số." hay không
    if (/^\d+\./.test(line)) {
      // Bước 2: Gắn TT (Số đầu dòng)
      // Tìm số đầu dòng (TT) và gắn vào đối tượng
      const ttMatch = line.match(/^\d+/);
      if (ttMatch) {
        currentItem["STT"] = ttMatch[0]; // Gắn giá trị TT (Số đầu dòng)
        line = line.replace(/^\d+\./, "").trim(); // Loại bỏ phần TT (bao gồm cả dấu chấm) khỏi dòng
      }

      // Gắn Khoa
      currentItem["Khoa"] = currentKhoa;

      currentKhoa = nextKhoa;

      // Bước 3: Gắn Số TC (là số đầu tiên sau TT)
      const tcMatch = line.match(/^\d+/); // Tìm số đầu tiên trong dòng
      if (tcMatch) {
        // Nếu tìm thấy số đầu tiên, gắn vào Số TC
        currentItem["Số TC"] = parseInt(tcMatch[0], 10); // Chuyển thành số nguyên
        line = line.replace(/^\d+/, "").trim(); // Loại bỏ Số TC khỏi dòng
      } else {
        // Nếu không tìm thấy số đầu tiên, gắn mặc định là 0
        currentItem["Số TC"] = 0;
      }

      // Bước 4: Gắn Lớp học phần (tất cả từ đầu dòng đến dấu đóng ngoặc đơn đầu tiên)
      // Tìm và lấy phần lớp học phần từ đầu dòng đến dấu đóng ngoặc đơn đầu tiên
      const classMatch = line.match(/^(.*?\))/); // Lấy tất cả đến dấu đóng ngoặc đơn đầu tiên
      if (classMatch) {
        currentItem["Lớp học phần"] = classMatch[0].trim(); // Gắn phần Lớp học phần (bao gồm dấu đóng ngoặc đơn)
        line = line.replace(classMatch[0], "").trim(); // Loại bỏ phần đã xử lý (Lớp học phần)
      }

      // Bước 5: Trích xuất tên giáo viên (bắt đầu từ sau dấu ngoặc đơn, đến trước số đầu tiên)
      // Tìm và trích xuất tên giáo viên từ sau dấu ngoặc đơn đến trước số đầu tiên
      const teacherMatch = line.match(/^(.*?)(\d+)/); // Lấy tất cả từ đầu dòng đến trước số đầu tiên
      if (teacherMatch) {
        currentItem["Giáo viên"] = teacherMatch[1].trim(); // Gắn phần trước số đầu tiên là tên giáo viên
        line = line.replace(teacherMatch[1], "").trim(); // Loại bỏ phần tên giáo viên khỏi dòng
      }

      // Bước 6: Trích xuất các số liệu
      // Tìm tất cả các số trong dòng, nếu không có thì trả về mảng rỗng
      const numbers = line.match(/(\d+(\.\d+)?)/g) || []; // Lấy tất cả các số, nếu không có thì trả về mảng rỗng

      // Gắn giá trị tương ứng cho các số liệu. Nếu thiếu giá trị thì gắn 0
      currentItem["Số tiết theo CTĐT"] = parseFloat(numbers[0] || 0);
      currentItem["Số SV"] = parseFloat(numbers[1] || 0);
      currentItem["Số tiết lên lớp được tính QC"] = parseFloat(numbers[2] || 0);
      currentItem["Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ"] = parseFloat(
        numbers[3] || 0
      );
      currentItem["Hệ số lớp đông"] = parseFloat(numbers[4] || 0);
      currentItem["QC"] = parseFloat(numbers[5] || 0);

      // Thêm đối tượng đã hoàn thiện vào mảng kết quả
      result.push(currentItem);
    }
  });

  return result; // Trả về mảng kết quả chứa các đối tượng đã xử lý
};

// Hàm tách dữ liệu thô ( chuỗi văn bản ) ra thành mảng chuỗi các lớp
const splitAndCleanLines = (text) => {
  // Danh sách các ký tự hoặc từ cần loại bỏ (dùng "includes" để kiểm tra sự tồn tại của chuỗi)
  const unwantedWords = [
    // "STT",
    "Số TC",
    "Lớp học phần",
    "Giáo viên",
    "Giáo viên", // 2 Giáo viên này khác nhau đấy, nếu còn bị key nào thừa thì log kq ra console rồi copy vào đây
    "Số tiết theo CTĐT",
    "Số SV",
    "Số tiết lên lớp được tính QC",
    "Hệ số lên lớp ngoài giờ",
    "HC",
    "Thạc sĩ",
    "Tiến sĩ",
    "Hệ số lớp đông",
    "QC",
    "Ghi chú",
  ];

  // Loại bỏ các từ không mong muốn
  let cleanedText = text;
  unwantedWords.forEach((word) => {
    // Kiểm tra xem có từ cần loại bỏ trong văn bản hay không và loại bỏ
    if (cleanedText.includes(word)) {
      cleanedText = cleanedText.split(word).join(""); // Xóa tất cả các lần xuất hiện của từ
    }
  });

  cleanedText = cleanedText.replace(/\s+/g, " ").trim();

  // Biểu thức chính quy để tách chuỗi khi gặp số và dấu chấm, đảm bảo không có số tiếp theo
  const splitPattern = /\b\d+\.\s+/;

  // Tách chuỗi thành các phần nhỏ dựa vào dấu chấm và số
  const lines = cleanedText
    .split(splitPattern)
    .filter((part) => part.trim() !== "");

  const result = [];

  // Xử lý từng dòng đã tách
  lines.forEach((line, index) => {
    // Nếu dòng sau khi làm sạch không rỗng, thêm vào kết quả
    if (line !== "") {
      // Gắn chỉ mục cho các dòng từ dòng thứ 2 trở đi
      result.push(index > 0 ? `${index}. ${line.trim()}` : line.trim());
    }
  });

  // console.log(result);

  return result;
};

// convert file quy chuẩn dạng word bằng thư viện mamoth
const convertWordToJSON = async (filePath) => {
  const data = [];

  try {
    const fileBuffer = fs.readFileSync(filePath);

    // Trích xuất văn bản thô từ file docx
    const result = await mammoth.extractRawText({ buffer: fileBuffer });
    let text = result.value;

    // Thay thế tất cả các ký tự xuống dòng (bao gồm cả \r\n và \n) bằng dấu cách
    text = text.replace(/\r?\n/g, " ");

    // Xóa các khoảng trắng thừa (liên tiếp nhiều khoảng trắng thành một khoảng trắng)
    text = text.replace(/\s+/g, " ").trim();

    // Tách văn bản thành các phần bắt đầu bằng chỉ mục số và dấu chấm
    const splitData = splitAndCleanLines(text);
    // Chuyển văn bản thành dạng các đối tượng
    const jsonData = parseDataToObjects(splitData);

    fs.unlinkSync(filePath);

    return jsonData;
  } catch (error) {
    console.error("Lỗi khi đọc file:", error);
    throw error; // Ném lỗi để biết có vấn đề trong quá trình xử lý
  }
};

// convert file quy chuẩn dạng pdf bằng thư viện pdf-parse
const convertPDFToJSON = async (filePath) => {
  try {
    // Đọc tệp PDF vào bộ đệm
    const dataBuffer = fs.readFileSync(filePath);

    // Sử dụng pdf-parse để trích xuất văn bản từ tệp PDF
    const data = await pdf(dataBuffer);

    // Lấy văn bản thô từ tệp PDF
    let extractedText = data.text;

    // Loại bỏ các dấu xuống dòng và các khoảng trắng thừa
    extractedText = extractedText.replace(/\r?\n|\r/g, " ").trim();

    // Xóa các khoảng trắng thừa (liên tiếp nhiều khoảng trắng thành một khoảng trắng)
    extractedText = extractedText.replace(/\s+/g, " ").trim();

    // Tách văn bản thành các phần bắt đầu bằng chỉ mục số và dấu chấm
    const splitData = splitAndCleanLines(extractedText);

    // Chuyển văn bản thành dạng các đối tượng
    const jsonData = parseDataToObjects(splitData);

    fs.unlinkSync(filePath);

    return jsonData;
  } catch (error) {
    console.error("Có lỗi xảy ra khi xử lý tệp PDF:", error);
    throw error; // Ném lỗi để biết có vấn đề trong quá trình xử lý
  }
};

// hàm xử lí trả về dữ liệu file quy chuẩn ( render bảng site thêm bảng quy chuẩn )
const handleUploadAndRender = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).send({ error: "No file uploaded" });
    }

    const filePath = path.join(__dirname, "../../uploads", req.file.filename);
    // console.log(filePath)

    // const fileExtension = path.extname(req.file.filename).toLowerCase(); // Lấy đuôi file
    const fileExtension = path.extname(req.file.originalname).toLowerCase();

    let result;

    // console.log(fileExtension)
    // Xử lý theo loại file
    if (fileExtension === ".xlsx" || fileExtension === ".xls") {
      result = await convertExcelToJSON(filePath);
      console.log("convert file quy chuẩn excel");
    } else if (fileExtension === ".docx") {
      result = await convertWordToJSON(filePath);
      console.log("convert file quy chuẩn word");
    } else if (fileExtension === ".pdf") {
      result = await convertPDFToJSON(filePath);
      console.log("convert file quy chuẩn PDF");
    } else {
      return res.status(400).send({ error: "Không đúng định dạng" });
    }

    // Gửi kết quả cho client
    res.send(result);
  } catch (error) {
    console.error("Error processing file:", error);
    res.status(500).send({ error: "Internal server error" });
  }
};

// kiểm tra tồn tại dữ liệu cũ ( tránh trường hợp import 2 file quy chuẩn bị trùng )
const checkDataQC = async (req, res) => {
  const tableName = process.env.DB_TABLE_QC; // Lấy tên bảng từ biến môi trường
  const { Dot, Ki, Nam } = req.body; // Lấy các giá trị từ body request

  // Câu truy vấn kiểm tra sự tồn tại của giá trị Khoa trong bảng
  const queryCheck = `SELECT EXISTS(SELECT 1 FROM ${tableName} WHERE Dot = ? AND Ki = ? AND Nam = ?) AS exist;`;

  let connection;
  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool
    const [results] = await connection.query(queryCheck, [Dot, Ki, Nam]); // Thực hiện truy vấn
    const exist = results[0].exist === 1;

    if (exist) {
      return res
        .status(200)
        .json({ message: "Dữ liệu đã tồn tại trong hệ thống." });
    } else {
      return res
        .status(404)
        .json({ message: "Dữ liệu không tồn tại trong hệ thống." });
    }
  } catch (err) {
    console.error("Lỗi khi kiểm tra file import:", err);
    return res.status(500).json({ error: "Lỗi kiểm tra cơ sở dữ liệu" });
  } finally {
    if (connection) connection.release(); // Giải phóng kết nối
  }
};

function tachLopHocPhan(chuoi) {
  // Kiểm tra đầu vào
  if (typeof chuoi !== "string" || chuoi.trim() === "") {
    return {
      TenLop: "",
      HocKi: null,
      NamHoc: null,
      Lop: "",
    };
  }

  // Mã lớp luôn nằm ở cặp ngoặc (...) cuối cùng (tránh lấy nhầm chú thích ở giữa như "(có thể thay thế)")
  const parenMatches = [...chuoi.matchAll(/\(\s*([^()]+?)\s*\)/g)];
  const lastParen =
    parenMatches.length > 0 ? parenMatches[parenMatches.length - 1] : null;
  const Lop = lastParen ? lastParen[1].trim() : "";

  let HocKi = null;
  let NamHoc = null;
  let temp = chuoi;

  if (lastParen) {
    const beforeParen = chuoi.slice(0, lastParen.index);
    const afterParen = chuoi.slice(lastParen.index + lastParen[0].length);
    const infoMatch = beforeParen.match(/-(\d+)-(\d+)(?:-\d+)?\s*$/);
    if (infoMatch) {
      HocKi = infoMatch[1];
      NamHoc = "20" + infoMatch[2];
      temp = beforeParen.slice(0, infoMatch.index) + afterParen;
    } else {
      temp = beforeParen + afterParen;
    }
  }

  const TenLop = temp.replace(/\s*-\s*/g, " ").trim();

  return {
    TenLop,
    HocKi,
    NamHoc,
    Lop,
  };
}

function processLecturerInfo(input, dataGiangVien, soGiangVien) {
  // Loại bỏ khoảng trắng thừa ở đầu và cuối chuỗi
  input = input.trim();

  // Tách chuỗi input tại dấu phân cách ";" hoặc "," để tách các tên
  const namesArray = input.split(/[,;]/).map((part) => part.trim());

  // Kiểm tra số lượng giảng viên cần xử lý
  let giangVienGiangDay;
  if (soGiangVien === 1) {
    // Lấy tên đầu tiên trong mảng, như hàm gốc
    giangVienGiangDay = cleanName(namesArray[0]);
  } else if (soGiangVien === 2) {
    // Lấy 2 tên đầu tiên trong mảng, nối chúng thành chuỗi
    giangVienGiangDay = namesArray
      .slice(0, 2)
      .map((name) => cleanName(name))
      .join(", "); // Nối thành chuỗi cách nhau bởi dấu phẩy
  } else {
    // Nếu soGiangVien không hợp lệ, gán giá trị mặc định là null
    giangVienGiangDay = null;
  }

  // Xử lý các giá trị còn lại
  const moiGiang = checkIfGuestLecturer(namesArray[0]); // Kiểm tra giảng viên mời
  const monGiangDayChinh = getMainTeachingSubject(namesArray[0], dataGiangVien); // Tìm môn giảng dạy chính

  // Nếu không có môn giảng dạy chính, giảng viên giảng dạy sẽ là null
  if (!monGiangDayChinh && soGiangVien === 1) {
    giangVienGiangDay = null;
  }

  // Trả về kết quả dưới dạng chuỗi
  return {
    giangVienGiangDay: giangVienGiangDay || "",
    moiGiang: moiGiang,
    monGiangDayChinh: monGiangDayChinh,
  };
}

// Hàm loại bỏ kí tự đặc biệt : PGS. TS ....
function cleanName(name) {
  const prefixes = [
    "PGS\\.?", // Phó Giáo sư (PGS, PGS.)
    "T(?:H)?S\\.?", // Tiến sĩ (TS, THS, thS, ...)
    "PGS\\.T(?:H)?S\\.?", // PGS.TS hoặc PGS.THS.
    "GS\\.T(?:H)?S\\.?", // GS.TS hoặc GS.THS.
    "\\(\\s*GVM\\s*\\)", // (GVM) với khoảng trắng tùy ý
    "GVMỜI", // GVMỜI
    "GIẢNG VIÊN MỜI", // GIẢNG VIÊN MỜI
  ];

  // Chỉnh regex để loại bỏ cả trường hợp có hoặc không có dấu cách sau học hàm/học vị
  const combinedRegex = new RegExp(`\\b(${prefixes.join("|")})\\.?\\s*`, "gi");

  // Thực hiện thay thế mà không làm thay đổi định dạng gốc của phần còn lại
  name = name.replace(combinedRegex, "").trim();

  // Loại bỏ dấu ngoặc và nội dung bên trong (nếu có)
  name = name.replace(/\(.*?\)/g, "").trim();

  // Loại bỏ ký tự đặc biệt, chỉ giữ lại chữ cái (cả in hoa lẫn in thường) và khoảng trắng
  name = name.replace(/[^a-zA-ZÀ-Ỹà-ỹ\s]/g, "").trim();

  return name;
}

// Hàm kiểm tra mời giảng
function checkIfGuestLecturer(name) {
  if (!name || typeof name !== "string") {
    return false; // Đảm bảo input hợp lệ, nếu không trả về false
  }

  const lowerCaseName = name.toLowerCase().trim(); // Chuyển về chữ thường để kiểm tra

  // Các mẫu ký hiệu mời giảng
  const invitePatterns = [
    "gvmời", // Mẫu ký hiệu mời giảng dạng chữ thường
    "giảng viên mời", // Mẫu khác của ký hiệu mời giảng
    "gvm", // Ký hiệu mời giảng đơn giản "gvm"
    "( gvm )", // Mẫu có dấu ngoặc
    "(gvm)", // Mẫu không có dấu cách trong ngoặc
  ];

  // Kiểm tra xem có mẫu ký hiệu mời giảng nào xuất hiện trong tên
  for (const pattern of invitePatterns) {
    if (lowerCaseName.includes(pattern)) {
      return true; // Nếu có ký hiệu mời giảng, trả về true
    }
  }

  return false; // Nếu không có ký hiệu mời giảng, trả về false
}

// Hàm tìm giảng viên trong dataGiangVien và trả về môn giảng dạy chính
function getMainTeachingSubject(name, dataGiangVien) {
  // Làm sạch tên đầu vào
  const cleanedName = cleanName(name).toLowerCase().trim(); // Chuyển về chữ thường

  // Tìm giảng viên trong danh sách, so sánh tên sau khi làm sạch
  const lecturer = dataGiangVien.find(
    (lecturer) => lecturer.HoTen.toLowerCase().trim() === cleanedName
  );

  // console.log("tìm thấy:", lecturer)
  // Nếu tìm thấy giảng viên, trả về môn giảng dạy chính, nếu không trả về null
  return lecturer ? lecturer.MonGiangDayChinh : null;
}

// Hàm lấy dữ liệu tổng hợp của giảng viên đang giảng dạy
const tongHopDuLieuGiangVien = async () => {
  const connection = await createPoolConnection(); // Tạo kết nối từ pool

  try {
    // Thực hiện hai truy vấn song song bằng Promise.all
    const [results1, results2] = await Promise.all([
      connection.execute(`SELECT HoTen, MonGiangDayChinh 
          FROM gvmoi 
          WHERE TinhTrangGiangDay = 1;
      `),
      connection.execute(
        "SELECT TenNhanVien AS HoTen, MonGiangDayChinh FROM nhanvien"
      ),
    ]);

    // Kết hợp kết quả từ hai truy vấn thành một mảng duy nhất
    const allResults = results1[0].concat(results2[0]);

    return allResults;
  } catch (error) {
    console.error("Error while fetching lecturer data:", error);
    return []; // Trả về mảng rỗng nếu có lỗi
  } finally {
    connection.release(); // Giải phóng kết nối sau khi hoàn thành
  }
};

// Hàm lấy dữ liệu map id he_dao_tao -> cap_do
const getCapDoMapping = async () => {
  try {
    const [rows] = await pool.query("SELECT id, cap_do FROM he_dao_tao");
    const capDoMap = {};
    rows.forEach(row => {
      capDoMap[row.id] = row.cap_do;
    });
    return capDoMap;
  } catch (error) {
    console.error("Lỗi khi lấy dữ liệu he_dao_tao:", error);
    return {};
  }
};

const formatDateValue = (dateValue) => {
  if (!dateValue || dateValue === '' || dateValue === null || dateValue === undefined) {
    return null;
  }

  let date = null;

  // Nếu đã là Date object
  if (dateValue instanceof Date) {
    date = new Date(dateValue);
  }
  // Nếu là string, thử parse
  else if (typeof dateValue === 'string') {
    // Format dd/mm/yyyy
    const parts = dateValue.split('/');
    if (parts.length === 3) {
      const day = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1; // Month is 0-indexed
      const year = parseInt(parts[2], 10);
      date = new Date(year, month, day);
      if (isNaN(date.getTime())) {
        date = null;
      }
    }

    // Nếu chưa parse được, thử parse ISO format hoặc các format khác
    if (!date) {
      date = new Date(dateValue);
      if (isNaN(date.getTime())) {
        date = null;
      }
    }
  }

  // Nếu không parse được date hợp lệ
  if (!date) {
    return null;
  }

  // Kiểm tra và điều chỉnh nếu rơi vào cuối tuần
  const dayOfWeek = date.getDay(); // 0 = Chủ nhật, 6 = Thứ 7

  if (dayOfWeek === 0) {
    // Chủ nhật -> lùi 2 ngày về Thứ 6
    date.setDate(date.getDate() - 2);

  } else if (dayOfWeek === 6) {
    // Thứ 7 -> lùi 1 ngày về Thứ 6
    date.setDate(date.getDate() - 1);
  }

  return date;
};

const importTableQC = async (jsonData, req) => {
  const tableName = process.env.DB_TABLE_QC; // Giả sử biến này có giá trị là "quychuan"

  const dataGiangVien = await tongHopDuLieuGiangVien(jsonData);
  // console.log(dataGiangVien);
  // Tạo kết nối và thực hiện truy vấn chèn hàng loạt
  const connection = await createPoolConnection();

  // 1. Tải bảng cấu hình ký tự bắt đầu để đối chiếu hệ đào tạo & đối tượng
  const prefixQuery = `
    SELECT 
      k.viet_tat,
      k.doi_tuong,
      h.he_dao_tao AS ten_he_dao_tao
    FROM kitubatdau k
    LEFT JOIN he_dao_tao h ON CAST(k.gia_tri_so_sanh AS UNSIGNED) = h.id;
  `;
  const [configs] = await connection.query(prefixQuery);
  const mappingMap = new Map();
  for (const config of configs) {
    if (config.viet_tat) {
      mappingMap.set(config.viet_tat.toUpperCase().trim(), {
        doi_tuong: config.doi_tuong,
        he_dao_tao: config.ten_he_dao_tao
      });
    }
  }

  // Câu lệnh INSERT với các cột cần thiết
  const queryInsert = `INSERT INTO ${tableName} (
    Khoa,
    Dot,
    KiHoc,
    NamHoc,
    GiaoVien,
    GiaoVienGiangDay,
    MoiGiang,
    SoTinChi,
    MaHocPhan,
    LopHocPhan,
    TenLop,
    BoMon,
    LL,
    SoTietCTDT,
    HeSoT7CN,
    SoSinhVien,
    HeSoLopDong,
    QuyChuan,
    GhiChu,
    NgayBatDau,
    NgayKetThuc,
    he_dao_tao,
    DoiTuong,
    isHdChinh
  ) VALUES ?;`; // Dấu '?' cho phép chèn nhiều giá trị một lần

  // Mảng để lưu tất cả giá trị cần chèn
  const allValues = [];

  // Chuẩn bị dữ liệu cho mỗi item trong jsonData
  jsonData.forEach((item, index) => {
    // tách lớp học phần
    const { TenLop, HocKi, NamHoc, Lop } = tachLopHocPhan(item["LopHocPhan"]);

    // tách từ cột giảng viên theo tkb, xử lí mời giảng?, tự điền tên, tự điền bộ môn
    // tham số 1 và 2 đại diện cho số lượng giảng viên giảng dạy của lớp đóđó
    let giangVienGiangDay, moiGiang, monGiangDayChinh;

    if (Lop.includes("CHAT") || Lop.includes("TSAT")) {
      ({ giangVienGiangDay, moiGiang, monGiangDayChinh } = processLecturerInfo(
        item["GiaoVien"],
        dataGiangVien,
        2
      ));
    } else {
      ({ giangVienGiangDay, moiGiang, monGiangDayChinh } = processLecturerInfo(
        item["GiaoVien"],
        dataGiangVien,
        1
      ));
    }

    // console.log("Giảng Viên Giảng Dạy:", giangVienGiangDay);

    // Lấy hệ đào tạo từ dữ liệu gốc
    let he_dao_tao = item["he_dao_tao"] || item["Hệ đào tạo"] || null;
    let doi_tuong = "Việt Nam"; // Mặc định là "Việt Nam"

    // Trích xuất tiền tố của Lop để map
    const matchPrefix = String(Lop || "").trim().match(/^[A-Za-z]+/);
    const prefix = matchPrefix ? matchPrefix[0].toUpperCase().trim() : "";

    if (mappingMap.has(prefix)) {
      const matchConfig = mappingMap.get(prefix);
      doi_tuong = matchConfig.doi_tuong || doi_tuong;
      if (!he_dao_tao) {
        he_dao_tao = matchConfig.he_dao_tao || null;
      }
    }

    // Lấy ngày bắt đầu và ngày kết thúc từ dữ liệu (hỗ trợ nhiều format key)
    const ngayBatDau = item["NgayBatDau"] || item["Ngày bắt đầu"] || null;
    const ngayKetThuc = item["NgayKetThuc"] || item["Ngày kết thúc"] || null;

    allValues.push([
      item["Khoa"] || null,
      item["Dot"] || null,
      item["Ki"] || null,
      item["Nam"] || null,
      item["GiaoVien"] || null,
      giangVienGiangDay,
      moiGiang || null,
      item["SoTinChi"] || null,
      item["MaHocPhan"] || null,
      TenLop || null,
      Lop || null,
      monGiangDayChinh,
      item["LL"] || null,
      item["SoTietCTDT"] || null,
      item["HeSoT7CN"] || null,
      item["SoSinhVien"] || null,
      item["HeSoLopDong"] || null,
      item["QuyChuan"] || null,
      item["GhiChu"] || null,
      formatDateValue(ngayBatDau),
      formatDateValue(ngayKetThuc),
      he_dao_tao,
      doi_tuong,
      1,
    ]);
  });

  let results = false;
  try {
    // Thực hiện chèn tất cả giá trị cùng lúc
    const [insertResult] = await connection.query(queryInsert, [allValues]);
    results = true;

    // Thực hiện cập nhật sau khi chèn
    const queryUpdate = `UPDATE ${tableName} SET MaHocPhan = CONCAT(Khoa, id);`;
    await connection.execute(queryUpdate);

    // Ghi log việc ban hành quy chuẩn thành công
    if (req && req.session) {
      try {
        const logQuery = `
          INSERT INTO lichsunhaplieu 
          (id_User, TenNhanVien, Khoa, LoaiThongTin, NoiDungThayDoi, ThoiGianThayDoi)
          VALUES (?, ?, ?, ?, ?, NOW())
        `;

        const userId = req.session?.userInfo?.ID || req.session?.userId || 0;
        const tenNhanVien = req.session?.userInfo?.TenNhanVien || req.session?.TenNhanVien || req.session?.username || 'Unknown User';
        const khoa = req.session?.userInfo?.MaPhongBan || req.session?.MaPhongBan || 'Unknown Department';
        const loaiThongTin = "Ban hành bảng tạm";

        // Lấy thông tin từ dữ liệu đầu tiên nếu có
        const dot = jsonData[0]?.Dot || "";
        const ki = jsonData[0]?.Ki || "";
        const nam = jsonData[0]?.Nam || "";

        const changeMessage = `${tenNhanVien} đã ban hành ${insertResult.affectedRows} môn học từ bảng tạm vào quy chuẩn chính thức. Kì ${ki}, đợt ${dot}, năm học ${nam}.`;

        await connection.query(logQuery, [
          userId,
          tenNhanVien,
          khoa,
          loaiThongTin,
          changeMessage,
        ]);

        console.log("Đã ghi log ban hành thành công");
      } catch (logError) {
        console.error("Lỗi khi ghi log ban hành:", logError);
      }
    }
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY" || error.errno === 1062) {
      // Trích xuất tên lớp học phần bị trùng từ sqlMessage
      let duplicateCourseName = "";
      let dupValue = "";
      if (error.sqlMessage) {
        const match = error.sqlMessage.match(/Duplicate entry '(.*?)' for key/i);
        if (match && match[1]) {
          dupValue = match[1];
          const dupString = match[1];
          // Tìm trong jsonData xem LopHocPhan nào khớp
          for (const item of jsonData) {
            const lopHocPhan = item["LopHocPhan"] || item["Lớp học phần"] || "";
            if (lopHocPhan && dupString.includes(lopHocPhan)) {
              duplicateCourseName = lopHocPhan;
              break;
            }
          }
        }
      }
      const dupMsg = duplicateCourseName
        ? ` (Tại lớp học phần: ${duplicateCourseName})`
        : "";

      const messageDetail = `Dữ liệu bị trùng lặp trong bảng quy chuẩn${dupMsg}. Giá trị bị trùng: "${dupValue}". Vui lòng chỉnh sửa lại: Trong cùng một đợt, kì, năm thì tên lớp (bao gồm Tên học phần + tên lớp) phải khác nhau.`;

      console.error("======================================");
      console.error("🚨 [LỖI TRÙNG DỮ LIỆU BAN HÀNH] 🚨");
      console.error("Nguyên nhân: Bản ghi đang ban hành đã bị trùng khóa duy nhất trong database.");
      console.error("Chi tiết từ MySQL:", error.sqlMessage || error.message);
      console.error("Lớp dự đoán bị lỗi:", duplicateCourseName || "Không thể map từ JSON");
      console.error("Giá trị SQL nhận được:", dupValue || "Không rõ");
      console.error("======================================");

      const err = new Error(messageDetail);
      err.code = "ER_DUP_ENTRY";
      throw err;
    }
    console.error("Error while inserting data:", error);
  } finally {
    connection.release();
  }

  return results;
};

const updateBanHanh = async (req, res) => {
  let connection;
  try {
    const NamHoc = req.params;
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Câu lệnh SQL để cập nhật trangthai
    const query1 = `UPDATE namhoc SET trangthai = ?`;
    const [result1] = await connection.query(query1, [0]);

    const query2 = `UPDATE namhoc SET trangthai = ? WHERE NamHoc = ?`;
    const [result2] = await connection.query(query2, [1, NamHoc.NamHoc]);
    // cập nhật bảng kì
    const query3 = `UPDATE ki SET trangthai = ?`;
    const [result3] = await connection.query(query3, [0]);

    const query4 = `UPDATE ki SET trangthai = ? WHERE value = ?`;
    const [result4] = await connection.query(query4, [1, NamHoc.Ki]);

    //update bảng đợt

    const query5 = `UPDATE dot SET trangthai = ?`;
    const [result5] = await connection.query(query5, [0]);

    const query6 = `UPDATE dot SET trangthai = ? WHERE value = ?`;
    const [result6] = await connection.query(query6, [1, NamHoc.Dot]);

    // Kiểm tra nếu không có dòng nào bị ảnh hưởng
    if (result2.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy năm học để cập nhật.",
      });
    }

    res.json({ success: true, message: "Cập nhật trạng thái thành công." });
  } catch (error) {
    console.error("Lỗi khi cập nhật dữ liệu:", error);
    res
      .status(500)
      .json({ success: false, message: "Cập nhật thất bại, lỗi server." });
  } finally {
    if (connection) connection.release(); // Giải phóng kết nối
  }
};

// hàm này chuẩn hóa tiêu đề trong file quy chuẩn word và Excel
const normalizeKeys = (data) => {
  const keyMap = {
    "Giáo viên": "Giáo Viên", // Chuẩn hóa các biến thể
    "Giáo Viên": "Giáo Viên", // Nếu tên trường là "Giáo Viên" thì chuẩn hóa thành "Giáo Viên"
    "Giao Vien": "Giáo Viên", // Nếu tên trường là "Giao Vien" thì chuẩn hóa thành "Giáo Viên"
    "giáo Viên": "Giáo Viên",
    "Giảng viên theo TKB": "Giáo Viên", // Map từ file Excel xuất ra
    "Số TC": "Số TC", // Các trường khác không thay đổi
    "Số SV": "Số SV",
    "Số tiết lên lớp giờ HC": "Số tiết lên lớp giờ HC",
    "Số tiết lên lớp": "Số tiết lên lớp được tính QC", // Map từ file Excel xuất ra
    "Hệ số lên lớp ngoài giờ": "Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ", // Map từ file Excel xuất ra
    "Ngày bắt đầu": "Ngày bắt đầu", // Map từ file Excel xuất ra
    "Ngày kết thúc": "Ngày kết thúc", // Map từ file Excel xuất ra
    "Hệ đào tạo": "Hệ đào tạo", // Map từ file Excel xuất ra
    // Thêm các cặp key khác nếu cần
  };

  return data.map((item) => {
    const normalizedItem = {};
    for (const key in item) {
      const normalizedKey = keyMap[key] || key; // Nếu không có trong keyMap thì giữ nguyên tên trường
      normalizedItem[normalizedKey] = item[key];
    }
    return normalizedItem;
  });
};

const importTableTam = async (jsonData) => {
  const tableName = process.env.DB_TABLE_TAM; // Giả sử biến này là "quychuan"

  // Tạo câu lệnh INSERT động
  const query = `
    INSERT INTO ${tableName} (
      Khoa,
      Dot,
      Ki,
      Nam,
      SoTinChi, 
      LopHocPhan, 
      GiaoVien, 
      NgayBatDau,
      NgayKetThuc,
      SoTietCTDT, 
      SoSinhVien, 
      LL, 
      HeSoT7CN, 
      HeSoLopDong, 
      QuyChuan,
      he_dao_tao,
      GhiChu 
    ) VALUES ?
  `;

  // Hàm format ngày từ string sang Date object hoặc null
  const formatDateValue = (dateValue) => {
    if (!dateValue || dateValue === '' || dateValue === null || dateValue === undefined) {
      return null;
    }

    // Nếu đã là Date object
    if (dateValue instanceof Date) {
      return dateValue;
    }

    // Nếu là string, thử parse
    if (typeof dateValue === 'string') {
      // Format dd/mm/yyyy
      const parts = dateValue.split('/');
      if (parts.length === 3) {
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // Month is 0-indexed
        const year = parseInt(parts[2], 10);
        const date = new Date(year, month, day);
        if (!isNaN(date.getTime())) {
          return date;
        }
      }

      // Thử parse ISO format hoặc các format khác
      const date = new Date(dateValue);
      if (!isNaN(date.getTime())) {
        return date;
      }
    }

    return null;
  };

  // hàm normalizeKeys chuẩn hóa lại đầu vào
  // phần filter sẽ lọc các lớp có quy chuẩn = 0 thì bỏ qua không thêm vào bảng tạm
  const normalizedData = normalizeKeys(jsonData);
  const values = normalizedData
    .filter((item) => {
      // Log giá trị của QC để kiểm tra
      // console.log("QC value:", item["QC"]);

      // Chuyển QC về kiểu số và kiểm tra xem nó có phải là NaN hoặc bằng 0 không
      const qcValue = parseFloat(item["QC"]);

      // Nếu bằng 0 hoặc rỗng thì bỏ qua không thêm
      return !isNaN(qcValue) && qcValue !== 0;
    })
    .map((item) => [
      // validateKhoa(item["Khoa"]) || null, // Đảm bảo giá trị null nếu trường bị thiếu
      item["Khoa"] || null,
      item["Dot"] || null,
      item["Ki"] || null,
      item["Nam"] || null,
      item["Số TC"] || 0,
      item["Lớp học phần"] || null,
      item["Giáo Viên"] || item["Giảng viên theo TKB"] || null,
      formatDateValue(item["Ngày bắt đầu"]),
      formatDateValue(item["Ngày kết thúc"]),
      item["Số tiết theo CTĐT"] || 0,
      item["Số SV"] || 0,
      item["Số tiết lên lớp được tính QC"] || item["Số tiết lên lớp"] || 0,
      item["Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ"] ||
      item["Hệ số lên lớp ngoài giờ HC/ Thạc sĩ/ Tiến sĩ"] ||
      item["Hệ số lên lớp ngoài giờ"] ||
      0,
      item["Hệ số lớp đông"] || 0,
      QcTkbFactory.normalize(item["QC"] || 0),
      item["Hệ đào tạo"] || null,
      item["Ghi chú"] || null,
    ]);

  // Kiểm tra nếu không có đối tượng hợp lệ
  if (values.length === 0) {
    console.log("Không có dữ liệu hợp lệ để thêm vào cơ sở dữ liệu.");
    return { success: false, message: "Không có dữ liệu hợp lệ để thêm vào cơ sở dữ liệu." }; // Nếu không có đối tượng hợp lệ, dừng lại
  }

  const connection = await createPoolConnection(); // Lấy kết nối từ pool
  try {
    // Thực hiện truy vấn với nhiều giá trị
    await connection.query(query, [values]);
    console.log("Thêm file quy chuẩn vào bảng Tam thành công");
    return { success: true };
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY" || err.errno === 1062) {
      const dupMatch = err.message.match(/Duplicate entry '(.+)' for key '(.+)'/);
      const dupValue = dupMatch ? dupMatch[1] : "không xác định";
      const dupKey = dupMatch ? dupMatch[2] : "unknown_key";

      const ki = values[0] ? values[0][2] : "";
      const dot = values[0] ? values[0][1] : "";
      const nam = values[0] ? values[0][3] : "";

      return {
        success: false,
        message: `Dữ liệu bị trùng lặp trong bảng tạm. Giá trị "${dupValue}" trùng với khóa unique ("${dupKey}") trong kỳ ${ki}, đợt ${dot}, năm học ${nam}. Vui lòng kiểm tra lại file Excel.`,
        errorCode: "DUPLICATE_ENTRY",
      };
    }
    console.error("Lỗi:", err.message || err);
    return { success: false, message: "Lưu dữ liệu thất bại!" };
  } finally {
    connection.release(); // Giải phóng kết nối
  }
};

const getIdUserByTeacherName = async (teacherName) => {
  const connection = await createPoolConnection(); // Lấy kết nối từ pool
  return new Promise((resolve, reject) => {
    const query = `SELECT id_User FROM nhanvien WHERE TenNhanVien = '${teacherName}'`;

    connection.query(query, (err, results) => {
      connection.release(); // Giải phóng kết nối sau khi truy vấn xong

      if (err) {
        console.error("Lỗi khi truy vấn bảng nhanvien:", err);
        reject(err);
        return;
      }

      if (results.length === 0) {
        resolve(null); // Không tìm thấy
      } else {
        resolve(results[0].id_User); // Trả về id_User của Giảng viên
      }
    });
  });
};

const importJSONToDB = async (jsonData) => {
  const tableLopName = "lop"; // Tên bảng lop
  const tableHocPhanName = "hocphan"; // Tên bảng hocphan
  const tableGiangDayName = "giangday"; // Tên bảng giangday

  // Các cột cho bảng lop
  const columnMaLop = "MaLop"; // Mã lớp
  const columnTenLop = "TenLop"; // Tên lớp
  const columnSoSinhVien = "SoSinhVien"; // Số sinh viên
  const columnNam = "NamHoc"; // Năm học
  const columnHocKi = "HocKi"; // Học kỳ
  const columnHeSoSV = "HeSoSV"; // Hệ số sinh viên

  // Các cột cho bảng hocphan
  const columnMaHocPhan = "MaHocPhan"; // Mã học phần
  const columnTenHocPhan = "TenHocPhan"; // Tên học phần
  const columnDVHT = "DVHT"; // Số tín chỉ

  // Các cột cho bảng giangday
  const columnIdUser = "id_User"; // ID Giảng viên
  const columnMaHocPhanGiangDay = "MaHocPhan"; // Mã học phần
  const columnMaLopGiangDay = "MaLop"; // Mã lớp
  const columnIdGVM = "Id_Gvm"; // ID giảng viên mời
  const columnGiaoVien = "GiaoVien"; // Tên Giảng viên
  const columnLenLop = "LenLop"; // LL
  const columnHeSoT7CN = "HeSoT7CN"; // Hệ số T7/CN
  const columnSoTietCTDT = "SoTietCTDT"; // Số tiết CTĐT

  let index = 1;

  const insertPromises = jsonData.map(async (item) => {
    const chuoi = item["Lớp học phần"];
    const { TenLop, HocKi, NamHoc, Lop } = tachLopHocPhan(chuoi);
    const tenGv = item["Giáo Viên"];
    const id_User = await getIdUserByTeacherName(tenGv); // Chờ lấy id_User

    if (id_User != null) {
      const connection = await createPoolConnection(); // Lấy kết nối từ pool

      const insertLopPromise = new Promise((resolve, reject) => {
        const queryLop = `INSERT INTO ${tableLopName} 
          (${columnMaLop}, ${columnTenLop}, ${columnSoSinhVien}, ${columnNam}, ${columnHocKi}, ${columnHeSoSV}) 
          VALUES (?, ?, ?, ?, ?, ?)`;

        connection.query(
          queryLop,
          [index, TenLop, item["Số SV"], NamHoc, HocKi, item["Hệ số lớp đông"]],
          (err, results) => {
            if (err) {
              console.error("Lỗi khi thêm vào bảng lop:", err);
              reject(err);
              return;
            }
            resolve(results);
          }
        );
      });

      const insertHocPhanPromise = new Promise((resolve, reject) => {
        const queryHocPhan = `INSERT INTO ${tableHocPhanName} 
          (${columnMaHocPhan}, ${columnTenHocPhan}, ${columnDVHT}) 
          VALUES (?, ?, ?)`;

        connection.query(
          queryHocPhan,
          [index, TenLop, item["Số TC"]],
          (err, results) => {
            if (err) {
              console.error("Lỗi khi thêm vào bảng hocphan:", err);
              reject(err);
              return;
            }
            resolve(results);
          }
        );
      });

      const insertGiangDayPromise = new Promise((resolve, reject) => {
        const queryGiangDay = `INSERT INTO ${tableGiangDayName} 
          (${columnIdUser}, ${columnMaHocPhanGiangDay}, ${columnMaLopGiangDay}, ${columnIdGVM}, ${columnGiaoVien}, ${columnLenLop}, ${columnHeSoT7CN}, ${columnSoTietCTDT}) 
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

        connection.query(
          queryGiangDay,
          [
            id_User,
            index,
            index,
            index,
            item["Giáo Viên"],
            item["LL"],
            item["Hệ số T7/CN"],
            item["Số tiết CTĐT"],
          ],
          (err, results) => {
            if (err) {
              console.error("Lỗi khi thêm vào bảng giangday:", err);
              reject(err);
              return;
            }
            resolve(results);
          }
        );
      });

      index++;
      await Promise.all([
        insertLopPromise,
        insertHocPhanPromise,
        insertGiangDayPromise,
      ]);
      connection.release(); // Giải phóng kết nối sau khi tất cả truy vấn đã hoàn thành
    }
  });

  try {
    await Promise.all(insertPromises);
    return true;
  } catch (error) {
    console.error("Lỗi tổng quát:", error);
    return false;
  }
};

const checkFile = async (req, res) => {
  console.log("Thực hiện kiểm tra dữ liệu trong bảng Tam");
  const tableName = process.env.DB_TABLE_TAM; // Lấy tên bảng từ biến môi trường
  const { Khoa, Dot, Ki, Nam } = req.body;

  let connection;

  try {
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Câu truy vấn kiểm tra sự tồn tại của giá trị Khoa trong bảng
    const queryCheck = `SELECT EXISTS(SELECT 1 FROM ${tableName} WHERE Khoa = ? AND Dot = ? AND Ki = ? AND Nam = ?) AS exist;`;

    // Thực hiện truy vấn
    const [results] = await connection.query(queryCheck, [Khoa, Dot, Ki, Nam]);

    // Kết quả trả về từ cơ sở dữ liệu
    const exist = results[0].exist === 1; // True nếu tồn tại, False nếu không tồn tại

    if (exist) {
      return res.status(200).json({
        message: "Dữ liệu đã tồn tại trong cơ sở dữ liệu",
        exists: true,
      });
    } else {
      return res.status(200).json({
        message: "Dữ liệu không tồn tại trong cơ sở dữ liệu",
        exists: false,
      });
    }
  } catch (err) {
    console.error("Lỗi khi kiểm tra file import:", err);
    return res.status(500).json({ error: "Lỗi kiểm tra cơ sở dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const deleteFile = async (req, res) => {
  const tableName = process.env.DB_TABLE_TAM; // Lấy tên bảng từ biến môi trường
  const { Khoa, Dot, Ki, Nam } = req.body;

  let connection;

  try {
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Query SQL để xóa row
    const sql = `DELETE FROM ${tableName} WHERE Khoa = ? AND Dot = ? AND Ki = ? AND Nam = ?`;

    // Thực hiện truy vấn
    const [results] = await connection.query(sql, [Khoa, Dot, Ki, Nam]);

    if (results.affectedRows === 0) {
      return res.status(404).json({ message: "Không tìm thấy dữ liệu" });
    }

    console.log(
      "Xóa dữ liệu bảng Tam ( trường hợp khi tại dữ liệu cũ ) thành công"
    );
    return res.status(200).json({ message: "Xóa thành công" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "Lỗi truy vấn", error: err });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const updateChecked = async (req, res) => {
  const role = req.session.role;
  const duyet = process.env.DUYET;
  const tableName = process.env.DB_TABLE_QC;

  if (role == duyet) {
    const jsonData = req.body;

    let connection;

    try {
      // Lấy kết nối từ createPoolConnection
      connection = await createPoolConnection();

      // Lấy thông tin user từ session để ghi log
      const userId = req.session.userId || req.session.userInfo?.ID || 0;
      const tenNhanVien = req.session.TenNhanVien || req.session.username || 'Unknown User';
      const maPhongBan = req.session.MaPhongBan || 'Unknown Department';

      // Lấy tên phòng ban thực tế từ database
      let tenPhongBan = maPhongBan;
      try {
        const [phongBanInfo] = await connection.query(
          "SELECT TenPhongBan FROM phongban WHERE MaPhongBan = ?",
          [maPhongBan]
        );
        if (phongBanInfo.length > 0) {
          tenPhongBan = phongBanInfo[0].TenPhongBan;
        }
      } catch (error) {
        console.log("Không lấy được tên phòng ban:", error);
      }

      // Tạo mảng các Promise cho từng item trong jsonData
      const updatePromises = jsonData.map((item) => {
        return new Promise((resolve, reject) => {
          const {
            Khoa,
            Dot,
            KiHoc,
            NamHoc,
            GiaoVien,
            GiaoVienGiangDay,
            MoiGiang,
            SoTinChi,
            MaHocPhan,
            LopHocPhan,
            TenLop,
            BoMon,
            LL,
            SoTietCTDT,
            HeSoT7CN,
            SoSinhVien,
            HeSoLopDong,
            QuyChuan,
            GhiChu,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            NgayBatDau,
            NgayKetThuc,
          } = item;
          const ID = item.ID;

          // Xây dựng câu lệnh cập nhật
          const queryUpdate = `
            UPDATE ${tableName}
            SET 
              Khoa = ?, 
              Dot = ?, 
              KiHoc = ?, 
              NamHoc = ?, 
              GiaoVien = ?, 
              GiaoVienGiangDay = ?, 
              MoiGiang = ?, 
              SoTinChi = ?, 
              MaHocPhan = ?, 
              LopHocPhan = ?, 
              TenLop = ?, 
              BoMon = ?, 
              LL = ?, 
              SoTietCTDT = ?, 
              HeSoT7CN = ?, 
              SoSinhVien = ?, 
              HeSoLopDong = ?, 
              QuyChuan = ?, 
              GhiChu = ?,
              KhoaDuyet = ?,
              DaoTaoDuyet = ?,
              TaiChinhDuyet = ?,
              NgayBatDau = ?,
              NgayKetThuc = ?
            WHERE ID = ?
              AND (KhoaDuyet = FALSE OR DaoTaoDuyet = FALSE OR TaiChinhDuyet = FALSE);
          `;

          // Tạo mảng các giá trị tương ứng với câu lệnh
          const values = [
            Khoa,
            Dot,
            KiHoc,
            NamHoc,
            GiaoVien,
            GiaoVienGiangDay,
            MoiGiang,
            SoTinChi,
            MaHocPhan,
            LopHocPhan,
            TenLop,
            BoMon,
            LL,
            SoTietCTDT,
            HeSoT7CN,
            SoSinhVien,
            HeSoLopDong,
            QuyChuan,
            GhiChu,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            NgayBatDau,
            NgayKetThuc,
            ID,
          ];

          // Thực hiện truy vấn cập nhật
          connection.query(queryUpdate, values, async (err, results) => {
            if (err) {
              console.error("Error:", err);
              reject(err);
              return;
            }

            // Ghi log cho việc duyệt nếu có thay đổi duyệt
            if (results.affectedRows > 0) {
              try {
                let logContent = [];
                if (KhoaDuyet === 1) {
                  logContent.push(`${tenPhongBan} thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
                }
                if (DaoTaoDuyet === 1) {
                  logContent.push(`Đào tạo thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
                }
                if (TaiChinhDuyet === 1) {
                  logContent.push(`Tài chính thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
                }

                if (logContent.length > 0) {
                  await connection.query(
                    "INSERT INTO lichsunhaplieu (id_User, TenNhanVien, Khoa, LoaiThongTin, NoiDungThayDoi, ThoiGianThayDoi) VALUES (?, ?, ?, ?, ?, NOW())",
                    [
                      userId,
                      tenNhanVien,
                      maPhongBan,
                      "Thay đổi thông tin giảng dạy",
                      logContent.join(". ")
                    ]
                  );
                }
              } catch (logError) {
                console.error("Lỗi ghi log:", logError);
              }
            }

            resolve(results);
          });
        });
      });

      // Chờ tất cả các truy vấn cập nhật hoàn tất
      await Promise.all(updatePromises);
      console.log("Duyệt thành công");
      res.status(200).json({ message: "Cập nhật thành công" });
    } catch (error) {
      console.error("Lỗi cập nhật:", error);
      res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
    } finally {
      if (connection) connection.release(); // Trả kết nối về pool
    }
  } else {
    res
      .status(403)
      .json({ error: "Bạn không có quyền thực hiện hành động này" });
  }
};

const updateDateAll = async (req, res) => {
  const tableName = process.env.DB_TABLE_QC;
  const jsonData = req.body;

  let connection;

  try {
    // Kiểm tra dữ liệu đầu vào
    if (!jsonData || jsonData.length === 0) {
      return res.status(400).json({ message: "Dữ liệu đầu vào trống" });
    }

    // Lấy kết nối từ createPoolConnection
    connection = await createPoolConnection();

    // Giới hạn số lượng bản ghi mỗi batch (tránh quá tải)
    const batchSize = 100;
    const batches = [];
    for (let i = 0; i < jsonData.length; i += batchSize) {
      batches.push(jsonData.slice(i, i + batchSize));
    }

    // Xử lý từng batch
    for (const batch of batches) {
      let updateQuery = `
        UPDATE ${tableName}
        SET
          NgayBatDau = CASE
      `;
      const updateValues = [];
      const ids = [];

      batch.forEach(({ ID, NgayBatDau, NgayKetThuc }) => {
        // Chuẩn hóa dữ liệu
        const validNgayBatDau = isNaN(new Date(NgayBatDau).getTime())
          ? null
          : NgayBatDau;
        const validNgayKetThuc = isNaN(new Date(NgayKetThuc).getTime())
          ? null
          : NgayKetThuc;

        // Thêm logic cập nhật cho NgayBatDau
        updateQuery += ` WHEN ID = ? THEN ? `;
        updateValues.push(ID, validNgayBatDau);

        // Thêm logic cập nhật cho NgayKetThuc
        if (!ids.includes(ID)) ids.push(ID);
      });

      updateQuery += `
        END, 
        NgayKetThuc = CASE
      `;

      batch.forEach(({ ID, NgayKetThuc }) => {
        const validNgayKetThuc = isNaN(new Date(NgayKetThuc).getTime())
          ? null
          : NgayKetThuc;
        updateQuery += ` WHEN ID = ? THEN ? `;
        updateValues.push(ID, validNgayKetThuc);
      });

      // Hoàn thiện truy vấn
      updateQuery += ` END WHERE ID IN (${ids.map(() => "?").join(", ")})`;
      updateValues.push(...ids);

      // Thực hiện truy vấn cập nhật
      await connection.query(updateQuery, updateValues);
    }

    res.status(200).json({ message: "Chèn ngày thành công" });
  } catch (error) {
    console.error("Lỗi cập nhật:", error);
    res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

// BACKUP KO ĐC XÓA
// const updateQC = async (req, res) => {
//   const role = req.session.role;
//   const duyet = process.env.DUYET;
//   const tableName = process.env.DB_TABLE_QC;
//   const jsonData = req.body;

//   let connection;

//   try {
//     // Lấy kết nối từ createPoolConnection
//     connection = await createPoolConnection();

//     let error_gv_rows = [];
//     // Duyệt qua từng phần tử trong jsonData
//     for (let item of jsonData) {
//       console.log(item);
//       const {
//         ID,
//         Khoa,
//         Dot,
//         KiHoc,
//         NamHoc,
//         GiaoVien,
//         GiaoVienGiangDay,
//         MoiGiang,
//         SoTinChi,
//         MaHocPhan,
//         LopHocPhan,
//         TenLop,
//         BoMon,
//         LL,
//         SoTietCTDT,
//         HeSoT7CN,
//         SoSinhVien,
//         HeSoLopDong,
//         QuyChuan,
//         GhiChu,
//         KhoaDuyet,
//         DaoTaoDuyet,
//         TaiChinhDuyet,
//         NgayBatDau,
//         NgayKetThuc,
//         he_dao_tao,
//       } = item;

//       // Check tránh quên chưa điền giảng viên
//       if (KhoaDuyet == 1) {
//         if (!GiaoVienGiangDay || GiaoVienGiangDay.length === 0) {
//           // return res.status(200).json({
//           //   message: `Lớp học phần ${LopHocPhan} (${TenLop}) chưa được điền giảng viên`,
//           // });
//           error_gv_rows.push(`${LopHocPhan} (${TenLop})`);
//           continue;
//         }

//         // Check không có dữ liệu giảng viên
//       }

//       // Nếu chưa duyệt đầy đủ, tiến hành cập nhật
//       const updateQuery = `
//         UPDATE ${tableName}
//         SET
//           GiaoVienGiangDay = ?,
//           MoiGiang = ?,
//           BoMon = ?,
//           GhiChu = ?,
//           KhoaDuyet = ?,
//           DaoTaoDuyet = ?,
//           TaiChinhDuyet = ?,
//           NgayBatDau = ?,
//           NgayKetThuc = ?,
//           he_dao_tao = ?
//         WHERE ID = ?
//       `;

//       const updateValues = [
//         GiaoVienGiangDay,
//         MoiGiang,
//         BoMon,
//         GhiChu,
//         KhoaDuyet,
//         DaoTaoDuyet,
//         TaiChinhDuyet,
//         isNaN(new Date(NgayBatDau).getTime()) ? null : NgayBatDau,
//         isNaN(new Date(NgayKetThuc).getTime()) ? null : NgayKetThuc,
//         he_dao_tao,
//         ID,
//       ];

//       await connection.query(updateQuery, updateValues);
//     }
//     let mess = "";

//     if (error_gv_rows.length > 0) {
//       mess = `<b>Dữ liệu không được lưu cho lớp sau do lỗi dữ liệu ở ô Giảng viên:</b> \n${error_gv_rows.join(
//         "\n "
//       )}`;
//     }

//     if (mess !== "") {
//       return res.status(200).json({ message: mess });
//     }

//     res.status(200).json({ message: "Cập nhật thành công" });
//   } catch (error) {
//     console.error("Lỗi cập nhật:", error);
//     res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
//   } finally {
//     if (connection) connection.release(); // Trả kết nối về pool
//   }
// };

// backup kiểu nhanh hơn
// const updateQC = async (req, res) => {
//   const jsonData = req.body;

//   let connection;

//   try {
//     // Lấy kết nối từ createPoolConnection
//     connection = await createPoolConnection();

//     const [gvmList] = await connection.query("select HoTen as name from gvmoi");
//     const [coHuuList] = await connection.query(
//       "select TenNhanVien as name from nhanvien"
//     );

//     let error_gv_rows = [];
//     const batchSize = 50; // Kích thước mỗi batch
//     const totalBatches = Math.ceil(jsonData.length / batchSize); // Tổng số batch cần xử lý

//     for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
//       const batch = jsonData.slice(
//         batchIndex * batchSize,
//         (batchIndex + 1) * batchSize
//       );

//       const batchPromises = batch.map(async (item) => {
//         const {
//           ID,
//           GiaoVienGiangDay,
//           MoiGiang,
//           BoMon,
//           GhiChu,
//           KhoaDuyet,
//           DaoTaoDuyet,
//           TaiChinhDuyet,
//           NgayBatDau,
//           NgayKetThuc,
//           he_dao_tao,
//           LopHocPhan,
//           TenLop,
//         } = item;

//         // Kiểm tra nếu thiếu dữ liệu giảng viên
//         if (KhoaDuyet == 1) {
//           // Nếu chưa điền giảng viên giảng dạy
//           if (!GiaoVienGiangDay || GiaoVienGiangDay.length === 0) {
//             error_gv_rows.push(
//               `${LopHocPhan} (${TenLop}) - chưa được điền giảng viên`
//             );
//             return Promise.resolve(); // Bỏ qua bản ghi lỗi
//           }

//           // Kiểm tra có bị thừa dấu , không
//           if (GiaoVienGiangDay.includes(",")) {
//             if (
//               he_dao_tao.includes("Đại học") ||
//               GiaoVienGiangDay.trim().endsWith(",")
//             ) {
//               error_gv_rows.push(
//                 `${LopHocPhan} (${TenLop}) - bị thừa dấu ',' `
//               );
//               return Promise.resolve(); // Bỏ qua bản ghi lỗi
//             }
//           }

//           // Nếu giảng viên giảng dạy không trùng khớp với dữ liệu db
//           let isValidName1 = false,
//             isValidName2 = true;

//           if (he_dao_tao.includes("Đại học")) {
//             if (MoiGiang == 1) {
//               isValidName1 = gvmList.some(
//                 (item) => item.name.trim() == GiaoVienGiangDay.trim()
//               );
//             } else {
//               isValidName1 = coHuuList.some(
//                 (item) => item.name.trim() == GiaoVienGiangDay.trim()
//               );
//             }
//           } else {
//             let GiangVien1 = GiaoVienGiangDay.trim();
//             let GiangVien2;
//             if (GiaoVienGiangDay.includes(",")) {
//               [GiangVien1 = "", GiangVien2 = ""] = GiaoVienGiangDay.split(
//                 ","
//               ).map((item) => item.trim());

//               if (MoiGiang == 1) {
//                 isValidName2 = gvmList.some(
//                   (item) => item.name.trim() == GiangVien2.trim()
//                 );
//               } else {
//                 isValidName2 = coHuuList.some(
//                   (item) => item.name.trim() == GiangVien2.trim()
//                 );
//               }
//             }

//             isValidName1 = coHuuList.some(
//               (item) => item.name.trim() == GiangVien1.trim()
//             );
//           }

//           if (isValidName1 == false || isValidName2 == false) {
//             error_gv_rows.push(
//               `${LopHocPhan} (${TenLop}) - vui lòng điền lại giảng viên`
//             );
//             return Promise.resolve(); // Bỏ qua bản ghi lỗi
//           }
//         }

//         const updateQuery = `
//           UPDATE quychuan
//           SET
//             GiaoVienGiangDay = ?,
//             MoiGiang = ?,
//             BoMon = ?,
//             GhiChu = ?,
//             KhoaDuyet = ?,
//             DaoTaoDuyet = ?,
//             TaiChinhDuyet = ?,
//             NgayBatDau = ?,
//             NgayKetThuc = ?,
//             he_dao_tao = ?
//           WHERE ID = ?
//         `;

//         const updateValues = [
//           GiaoVienGiangDay,
//           MoiGiang,
//           BoMon,
//           GhiChu,
//           KhoaDuyet,
//           DaoTaoDuyet,
//           TaiChinhDuyet,
//           isNaN(new Date(NgayBatDau).getTime()) ? null : NgayBatDau,
//           isNaN(new Date(NgayKetThuc).getTime()) ? null : NgayKetThuc,
//           he_dao_tao,
//           ID,
//         ];

//         return connection.query(updateQuery, updateValues);
//       });

//       // Chờ xử lý tất cả các promise trong batch
//       await Promise.all(batchPromises);
//     }

//     let mess = "";

//     if (error_gv_rows.length > 0) {
//       mess = `<b>Dữ liệu không được lưu cho lớp sau do lỗi dữ liệu ở ô Giảng viên:</b> \n${error_gv_rows.join(
//         "\n "
//       )}`;
//     }

//     if (mess !== "") {
//       return res.status(200).json({ message: mess });
//     }

//     res.status(200).json({ message: "Cập nhật thành công" });
//   } catch (error) {
//     console.error("Lỗi cập nhật:", error);
//     res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
//   } finally {
//     if (connection) connection.release(); // Trả kết nối về pool
//   }
// };

const updateQC = async (req, res) => {
  const jsonData = req.body;

  // Lấy ID người dùng và tên người dùng từ session
  const userId = req.session.userId || req.session.userInfo?.ID || 0;
  const tenNhanVien = req.session.TenNhanVien || req.session.username || 'Unknown User';


  let connection;

  try {
    // Lấy kết nối từ createPoolConnection
    connection = await createPoolConnection();

    // Import utility function để ghi log
    const { logQuyChuanChanges } = require("../utils/logChanges");

    const [gvmList] = await connection.query("SELECT HoTen AS name FROM gvmoi");
    const [coHuuList] = await connection.query(
      "SELECT TenNhanVien AS name FROM nhanvien"
    );

    // const validNames = new Set([
    //   ...gvmList.map((gvm) => gvm.name.trim()),
    //   ...coHuuList.map((nv) => nv.name.trim()),
    // ]);

    const capDoMapping = await getCapDoMapping();

    const coHuuSet = new Set(coHuuList.map((nv) => nv.name.trim()));
    const gvmListSet = new Set(gvmList.map((gvm) => gvm.name.trim()));

    const error_gv_rows = [];
    const updates = [];
    const updateIDs = [];

    // Chuẩn bị dữ liệu cập nhật
    for (const item of jsonData) {
      const {
        ID,
        GiaoVienGiangDay,
        MoiGiang,
        BoMon,
        GhiChu,
        KhoaDuyet,
        DaoTaoDuyet,
        TaiChinhDuyet,
        NgayBatDau,
        NgayKetThuc,
        he_dao_tao,
        LopHocPhan,
        TenLop,
      } = item;

      if (KhoaDuyet == 1) {
        // Check cú pháp
        // Nếu chưa điền giảng viên
        if (!GiaoVienGiangDay || GiaoVienGiangDay.trim() === "") {
          error_gv_rows.push(
            `${LopHocPhan} (${TenLop}) - Chưa nhập giảng viên`
          );
          continue;
        }

        // Lấy cấp độ từ map, nếu không có thì gán mặc định để an toàn (ví dụ: gán 1 nếu bạn muốn kiểm tra)
        const cap_do = capDoMapping[he_dao_tao];

        // Nếu là hệ đại học và tên chứa dấu , (cap_do < 3 là đại học/cao đẳng)
        if (
          GiaoVienGiangDay?.includes(",") &&
          cap_do < 3
        ) {
          error_gv_rows.push(
            `${LopHocPhan} (${TenLop}) - lớp đại học chỉ được 1 giảng viên và không có dấu ','`
          );
          continue;
        }

        // Check tên và tích mời giảng
        if (MoiGiang == 0) {
          // Cả tên 1 và 2 (nếu có) đều phải là cơ hữu
          const names = GiaoVienGiangDay
            ? GiaoVienGiangDay.split(",").map((n) => n.trim())
            : [];
          const invalidNames = names.filter((name) => !coHuuSet.has(name));

          if (invalidNames.length > 0) {
            error_gv_rows.push(
              `${LopHocPhan} (${TenLop}) - giảng viên cơ hữu không hợp lệ: ${invalidNames.join(
                ", "
              )}`
            );
            continue;
          }
        } else {
          // Nếu mời giảng = 1
          const names = GiaoVienGiangDay
            ? GiaoVienGiangDay.split(",").map((n) => n.trim())
            : [];

          if (names.length === 2) {
            const invalidNames = [];

            if (!coHuuSet.has(names[0])) {
              invalidNames.push(
                `Giảng viên cơ hữu 1 không hợp lệ: ${names[0]}`
              );
            }
            if (!gvmListSet.has(names[1])) {
              invalidNames.push(`Giảng viên mời 2 không hợp lệ: ${names[1]}`);
            }

            if (invalidNames.length > 0) {
              error_gv_rows.push(
                `${LopHocPhan} (${TenLop}) - ${invalidNames.join(", ")}`
              );
              continue;
            }
          } else {
            // Nếu chỉ có 1 giảng viên
            if (!gvmListSet.has(GiaoVienGiangDay.trim())) {
              error_gv_rows.push(
                `${LopHocPhan} (${TenLop}) - Giảng viên mời không hợp lệ: ${GiaoVienGiangDay}`
              );
              continue;
            }
          }
        }
      }

      updateIDs.push(ID);
      updates.push({
        ID,
        GiaoVienGiangDay,
        MoiGiang,
        BoMon,
        GhiChu,
        KhoaDuyet,
        DaoTaoDuyet,
        TaiChinhDuyet,
        NgayBatDau: isNaN(new Date(NgayBatDau).getTime()) ? null : NgayBatDau,
        NgayKetThuc: isNaN(new Date(NgayKetThuc).getTime())
          ? null
          : NgayKetThuc,
        he_dao_tao,
        LopHocPhan,
        TenLop,
      });
    }

    // Lấy dữ liệu cũ trước khi cập nhật để ghi log
    const oldDataMap = {};
    if (updateIDs.length > 0) {
      const selectQuery = `
        SELECT * FROM quychuan
        WHERE ID IN (${updateIDs.join(", ")})
      `;
      const [oldDataRows] = await connection.query(selectQuery);

      // Tạo map từ ID đến dữ liệu cũ
      for (const row of oldDataRows) {
        oldDataMap[row.ID] = row;
      }
    }

    if (updates.length > 0) {
      const updateQuery = `
        UPDATE quychuan
        SET
          GiaoVienGiangDay = CASE ID
            ${updates
          .map(
            (u) =>
              `WHEN ${u.ID} THEN ${connection.escape(u.GiaoVienGiangDay)}`
          )
          .join(" ")}
          END,
          MoiGiang = CASE ID
            ${updates.map((u) => `WHEN ${u.ID} THEN ${u.MoiGiang}`).join(" ")}
          END,
          BoMon = CASE ID
            ${updates
          .map((u) => `WHEN ${u.ID} THEN ${connection.escape(u.BoMon)}`)
          .join(" ")}
          END,
          GhiChu = CASE ID
            ${updates
          .map((u) => `WHEN ${u.ID} THEN ${connection.escape(u.GhiChu)}`)
          .join(" ")}
          END,
          KhoaDuyet = CASE ID
            ${updates.map((u) => `WHEN ${u.ID} THEN ${u.KhoaDuyet}`).join(" ")}
          END,
          DaoTaoDuyet = CASE ID
            ${updates
          .map((u) => `WHEN ${u.ID} THEN ${u.DaoTaoDuyet}`)
          .join(" ")}
          END,
          TaiChinhDuyet = CASE ID
            ${updates
          .map((u) => `WHEN ${u.ID} THEN ${u.TaiChinhDuyet}`)
          .join(" ")}
          END,
          NgayBatDau = CASE ID
            ${updates
          .map((u) =>
            u.NgayBatDau
              ? `WHEN ${u.ID} THEN ${connection.escape(u.NgayBatDau)}`
              : `WHEN ${u.ID} THEN NULL`
          )
          .join(" ")}
          END,
          NgayKetThuc = CASE ID
            ${updates
          .map((u) =>
            u.NgayKetThuc
              ? `WHEN ${u.ID} THEN ${connection.escape(u.NgayKetThuc)}`
              : `WHEN ${u.ID} THEN NULL`
          )
          .join(" ")}
          END,
          he_dao_tao = CASE ID
            ${updates
          .map(
            (u) => `WHEN ${u.ID} THEN ${connection.escape(u.he_dao_tao)}`
          )
          .join(" ")}
          END
        WHERE ID IN (${updateIDs.join(", ")});
      `;

      await connection.query(updateQuery);

      // Lấy dữ liệu mới sau khi cập nhật và ghi log thay đổi
      const [updatedRows] = await connection.query(`
        SELECT * FROM quychuan
        WHERE ID IN (${updateIDs.join(", ")})
      `);

      // Ghi log cho từng dòng dữ liệu đã cập nhật
      for (const updatedRow of updatedRows) {
        const oldData = oldDataMap[updatedRow.ID];
        if (oldData) {
          // Gọi hàm ghi log thay đổi từ utils/logChanges.js
          await logQuyChuanChanges(
            connection,
            oldData,
            updatedRow,
            req
          );
        }
      }
    }

    let mess = "";

    if (error_gv_rows.length > 0) {
      mess = `<b>Dữ liệu không được lưu cho lớp sau do lỗi dữ liệu ở ô Giảng viên:</b> \n${error_gv_rows.join(
        "\n "
      )}`;
    }

    if (mess !== "") {
      return res.status(200).json({ message: mess });
    }

    res.status(200).json({ message: "Cập nhật thành công" });
  } catch (error) {
    console.error("Lỗi cập nhật:", error);
    res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const capNhatTen_BoMon = async (req, res) => {
  // console.log("Đang xử lý yêu cầu cập nhật...");

  // Nhận dữ liệu từ client
  const { GiaoVienGiangDay, BoMon, ID } = req.body;

  // Lấy ID người dùng và tên người dùng từ session
  const userId = req.session.userId || req.session.userInfo?.ID || 0;
  const tenNhanVien = req.session.TenNhanVien || req.session.username || 'Unknown User';

  console.log("User ID:", userId);
  console.log("User Name:", tenNhanVien);

  // Kiểm tra dữ liệu đầu vào
  if (!ID || !GiaoVienGiangDay || !BoMon) {
    return res
      .status(400)
      .json({ message: "ID, GiaoVienGiangDay và BoMon là bắt buộc!" });
  }

  let connection;

  try {
    // Lấy kết nối từ pool
    connection = await createPoolConnection();

    // Import utility function để ghi log
    const { logQuyChuanChanges } = require("../utils/logChanges");

    // Lấy dữ liệu cũ TRƯỚC khi cập nhật
    const [oldDataRows] = await connection.query(
      "SELECT * FROM quychuan WHERE ID = ?",
      [ID]
    );

    const oldData = oldDataRows[0];

    // Nếu không tìm thấy dữ liệu cũ, trả về lỗi
    if (!oldData) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy giảng viên với ID này!" });
    }

    // Câu lệnh SQL để cập nhật dữ liệu
    const sql = `
      UPDATE quychuan
      SET GiaoVienGiangDay = ?, BoMon = ?
      WHERE ID = ?
    `;
    const values = [GiaoVienGiangDay, BoMon, ID];

    // Thực thi truy vấn
    const [result] = await connection.execute(sql, values);

    // Kiểm tra xem có dòng nào được cập nhật không
    if (result.affectedRows > 0) {
      // Lấy dữ liệu mới SAU khi cập nhật
      const [newDataRows] = await connection.query(
        "SELECT * FROM quychuan WHERE ID = ?",
        [ID]
      );

      const newData = newDataRows[0];

      // Ghi log thay đổi
      await logQuyChuanChanges(
        connection,
        oldData,
        newData,
        req
      );

      return res.status(200).json({ message: "Cập nhật thành công!" });
    } else {
      return res
        .status(404)
        .json({ message: "Không tìm thấy giảng viên với ID này!" });
    }
  } catch (error) {
    console.error("Lỗi khi cập nhật giảng viên:", error);
    return res.status(500).json({ message: "Có lỗi xảy ra khi cập nhật!" });
  } finally {
    // Trả kết nối về pool sau khi xử lý xong
    if (connection) {
      connection.release(); // Release kết nối lại về pool
    }
  }
};

const phongBanDuyet = async (req, res) => {
  const tableName = process.env.DB_TABLE_QC; // Bảng cần cập nhật
  const jsonData = req.body; // Dữ liệu đầu vào

  // Lấy kết nối từ pool
  const connection = await createPoolConnection();

  try {
    // Kiểm tra nếu không có dữ liệu thì không cần thực hiện gì
    if (!jsonData || jsonData.length === 0) {
      return res.status(400).json({ message: "Dữ liệu đầu vào trống" });
    }

    // Lấy thông tin user từ session để ghi log
    const userId = req.session.userId || req.session.userInfo?.ID || 0;
    const tenNhanVien = req.session.TenNhanVien || req.session.username || 'Unknown User';
    const maPhongBan = req.session.MaPhongBan || 'Unknown Department';

    // Lấy tên phòng ban thực tế từ database
    let tenPhongBan = maPhongBan;
    try {
      const [phongBanInfo] = await connection.query(
        "SELECT TenPhongBan FROM phongban WHERE MaPhongBan = ?",
        [maPhongBan]
      );
      if (phongBanInfo.length > 0) {
        tenPhongBan = phongBanInfo[0].TenPhongBan;
      }
    } catch (error) {
      console.log("Không lấy được tên phòng ban:", error);
    }

    // Giới hạn số lượng bản ghi mỗi batch (để tránh quá tải query)
    const batchSize = 100;
    const batches = [];
    for (let i = 0; i < jsonData.length; i += batchSize) {
      batches.push(jsonData.slice(i, i + batchSize));
    }

    // Xử lý từng batch
    for (const batch of batches) {

      // Lấy dữ liệu cũ trước khi cập nhật để ghi log
      const ids = batch.map(item => item.ID);
      const [oldDataRows] = await connection.query(
        `SELECT ID, LopHocPhan, TenLop, KhoaDuyet, DaoTaoDuyet, TaiChinhDuyet FROM ${tableName} WHERE ID IN (${ids.map(() => "?").join(", ")})`,
        ids
      );

      // Tạo map từ ID đến dữ liệu cũ
      const oldDataMap = {};
      for (const row of oldDataRows) {
        oldDataMap[row.ID] = row;
      }

      let updateQuery = `
        UPDATE ${tableName}
        SET 
          KhoaDuyet = CASE
      `;

      const updateValues = [];

      batch.forEach((item) => {
        const { ID, KhoaDuyet, DaoTaoDuyet, TaiChinhDuyet } = item;
        updateQuery += ` WHEN ID = ? THEN ?`;
        updateValues.push(ID, KhoaDuyet);
      });

      updateQuery += ` END, DaoTaoDuyet = CASE `;

      batch.forEach((item) => {
        const { ID, DaoTaoDuyet } = item;
        updateQuery += ` WHEN ID = ? THEN ?`;
        updateValues.push(ID, DaoTaoDuyet);
      });

      updateQuery += ` END, TaiChinhDuyet = CASE `;

      batch.forEach((item) => {
        const { ID, TaiChinhDuyet } = item;
        updateQuery += ` WHEN ID = ? THEN ?`;
        updateValues.push(ID, TaiChinhDuyet);
      });

      updateQuery += ` END WHERE ID IN (${ids.map(() => "?").join(", ")})`;

      updateValues.push(...ids);

      // Thực hiện truy vấn cập nhật hàng loạt
      await connection.query(updateQuery, updateValues);

      // Ghi log cho từng item trong batch - so sánh với dữ liệu cũ
      for (const item of batch) {
        const { ID, KhoaDuyet, DaoTaoDuyet, TaiChinhDuyet } = item;
        const oldData = oldDataMap[ID];

        if (oldData) {
          const { LopHocPhan, TenLop } = oldData;
          let logContent = [];

          // Ghi log cho Khoa duyệt
          if (Number(oldData.KhoaDuyet) !== Number(KhoaDuyet)) {
            if (Number(KhoaDuyet) === 1) {
              logContent.push(`${tenPhongBan} thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
            } else {
              logContent.push(`${tenPhongBan} thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Hủy duyệt`);
            }
          }

          // Ghi log cho Đào tạo duyệt
          if (Number(oldData.DaoTaoDuyet) !== Number(DaoTaoDuyet)) {
            if (Number(DaoTaoDuyet) === 1) {
              logContent.push(`Đào tạo thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
            } else {
              logContent.push(`Đào tạo thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Hủy duyệt`);
            }
          }

          // Ghi log cho Tài chính duyệt  
          if (Number(oldData.TaiChinhDuyet) !== Number(TaiChinhDuyet)) {
            if (Number(TaiChinhDuyet) === 1) {
              logContent.push(`Tài chính thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Đã duyệt`);
            } else {
              logContent.push(`Tài chính thay đổi duyệt môn "${LopHocPhan} - ${TenLop}": Hủy duyệt`);
            }
          }

          if (logContent.length > 0) {
            await connection.query(
              "INSERT INTO lichsunhaplieu (id_User, TenNhanVien, Khoa, LoaiThongTin, NoiDungThayDoi, ThoiGianThayDoi) VALUES (?, ?, ?, ?, ?, NOW())",
              [
                userId,
                tenNhanVien,
                maPhongBan,
                "Thay đổi thông tin giảng dạy",
                logContent.join(". ")
              ]
            );
          }
        }
      }
    }

    res.status(200).json({ message: "Cập nhật thành công" });
  } catch (error) {
    console.error("Lỗi cập nhật:", error);
    res.status(500).json({ error: "Có lỗi xảy ra khi cập nhật dữ liệu" });
  } finally {
    if (connection) connection.release(); // Trả kết nối về pool
  }
};

const getDanhXung = (gioiTinh) => {
  return gioiTinh === "Nam" ? "Ông" : gioiTinh === "Nữ" ? "Bà" : "";
};

const getGvmId = async (HoTen) => {
  const query = "SELECT id_Gvm FROM `gvmoi` WHERE HoTen = ?";

  let connection;
  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool
    const [rows] = await connection.query(query, [HoTen]); // Thực hiện truy vấn
    return rows.length > 0 ? rows[0].id_Gvm : null; // Trả về id_Gvm hoặc null nếu không tìm thấy
  } catch (error) {
    console.error("Lỗi khi lấy id giảng viên mời:", error);
    throw error;
  } finally {
    if (connection) connection.release(); // Trả lại kết nối về pool
  }
};

const getNhanvienId = async (HoTen) => {
  const query = "SELECT id_User FROM `nhanvien` WHERE TenNhanVien = ?";

  let connection;
  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool
    const [rows] = await connection.query(query, [HoTen]); // Thực hiện truy vấn
    return rows.length > 0 ? rows[0].id_User : null; // Trả về id_User hoặc null nếu không tìm thấy
  } catch (error) {
    console.error("Lỗi khi lấy id nhân viên:", error);
    throw error;
  } finally {
    if (connection) connection.release(); // Trả lại kết nối về pool
  }
};

const hocPhanDaTonTai = async (TenHocPhan) => {
  const query = `
    SELECT TenHocPhan 
    FROM hocphan 
    WHERE LOWER(REPLACE(TRIM(TenHocPhan), '  ', ' ')) = LOWER(REPLACE(TRIM(?), '  ', ' '))
  `;

  let connection;
  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool
    const [rows] = await connection.query(query, [TenHocPhan]); // Thực hiện truy vấn
    return rows.length > 0; // Kiểm tra xem học phần có tồn tại hay không
  } catch (error) {
    console.error("Lỗi khi kiểm tra học phần:", error);
    throw error;
  } finally {
    if (connection) connection.release(); // Trả lại kết nối về pool
  }
};

const themHocPhan = async (TenHocPhan, DVHT, Khoa) => {
  const query = `
    INSERT INTO hocphan (TenHocPhan, DVHT, Khoa)
    VALUES (?, ?, ?)
  `;
  const values = [TenHocPhan, DVHT, Khoa];

  let connection;
  try {
    connection = await createPoolConnection(); // Lấy kết nối từ pool
    await connection.query(query, values); // Thực hiện truy vấn
  } catch (error) {
    console.error("Lỗi khi thêm học phần:", error);
    throw error;
  } finally {
    if (connection) connection.release(); // Trả lại kết nối về pool
  }
};

// Xét xem đã duyệt hết chưa để lưu
const TaiChinhCheckAll = async (Dot, KiHoc, NamHoc) => {
  let kq = ""; // Biến để lưu kết quả

  const connection = await createPoolConnection();

  try {
    const query = `SELECT MaPhongBan FROM phongban WHERE isKhoa = 1`;
    const [results, fields] = await connection.query(query);

    // Chọn theo từng phòng ban
    for (let i = 0; i < results.length; i++) {
      const MaPhongBan = results[i].MaPhongBan;

      const checkQuery = `
        SELECT TaiChinhDuyet FROM quychuan 
        WHERE Khoa = ? AND Dot = ? AND KiHoc = ? AND NamHoc = ?`;
      const [check, checkFields] = await connection.query(checkQuery, [
        MaPhongBan,
        Dot,
        KiHoc,
        NamHoc,
      ]);

      let checkAll = true;

      for (let j = 0; j < check.length; j++) {
        if (check[j].TaiChinhDuyet == 0) {
          checkAll = false;
          break;
        }
      }

      if (checkAll === true && check.length > 0) {
        kq += MaPhongBan + ",";
      }
    }
  } finally {
    if (connection) connection.release();
  }

  return kq;
};

const { DON_GIA_EXPR } = require('../queries/hopdongQueries');

const saveDataGvmDongHocPhi = async (req, res, daDuyetHetArray, connection) => {
  const { dot, ki, namHoc } = req.body;

  // Lưu hệ đóng học phí

  // Lưu hệ mật mã
  const khoaPlaceholders = daDuyetHetArray.map(() => '?').join(', ');
  const query2 = `
    SELECT
        qc.he_dao_tao, qc.Dot, qc.KiHoc, qc.NamHoc, qc.KhoaDuyet, qc.DaoTaoDuyet, qc.TaiChinhDuyet, qc.DaLuu,
        gv.id_Gvm, gv.DienThoai, gv.Email, gv.MaSoThue, gv.HoTen, gv.NgaySinh,
        gv.HocVi, gv.ChucVu, gv.HSL, gv.CCCD, gv.NgayCapCCCD, gv.NoiCapCCCD,
        gv.DiaChi, gv.STK, gv.NganHang, gv.MaPhongBan, gv.GioiTinh, gv.NoiCongTac, gv.MonGiangDayChinh AS MaBoMon,
        SUM(qc.QuyChuan) AS TongSoTiet,
        MIN(qc.NgayBatDau) AS NgayBatDau,
        MAX(qc.NgayKetThuc) AS NgayKetThuc,
        ${DON_GIA_EXPR('qc', 'Khoa')} AS DonGia
    FROM
        quychuan qc
    JOIN
        gvmoi gv ON SUBSTRING_INDEX(qc.GiaoVienGiangDay, ' - ', 1) = gv.HoTen
    WHERE
        qc.DaLuu = 0 AND qc.Dot = ? AND qc.KiHoc = ? AND qc.NamHoc = ?
        AND qc.MoiGiang = 1 AND gv.isQuanDoi != 1
        AND qc.he_dao_tao IN (SELECT id FROM he_dao_tao WHERE cap_do = 1)
        AND qc.Khoa IN (${khoaPlaceholders})
    GROUP BY
        gv.MaPhongBan, qc.he_dao_tao, qc.Dot, qc.KiHoc, qc.NamHoc, qc.KhoaDuyet, qc.DaoTaoDuyet, qc.TaiChinhDuyet, qc.DaLuu,
        gv.id_Gvm, gv.DienThoai, gv.Email, gv.MaSoThue, gv.HoTen, gv.NgaySinh,
        gv.HocVi, gv.ChucVu, gv.HSL, gv.CCCD, gv.NgayCapCCCD, gv.NoiCapCCCD,
        gv.DiaChi, gv.STK, gv.NganHang, gv.MaPhongBan, gv.GioiTinh, gv.NoiCongTac, gv.MonGiangDayChinh;
    `;

  const value = [dot, ki, namHoc, ...daDuyetHetArray];

  try {
    const [dataJoin] = await connection.query(query2, value);

    // Kiểm tra xem có dữ liệu không
    if (!dataJoin || dataJoin.length === 0) {
      console.log("Không có dữ liệu hợp đồng");
      return 0;
    }

    //const daDuyetHet = await TaiChinhCheckAll(dot, ki, namHoc);
    //const daDuyetHetArray = daDuyetHet.split(","); // Chuyển đổi thành mảng

    // Chuẩn bị dữ liệu để chèn từng loạt
    //const insertValues = dataJoin.map((item) => {
    const insertValues = await Promise.all(
      dataJoin
        .filter(
          (item) =>
            item.TaiChinhDuyet != 0 &&
            item.DaLuu == 0
        ) // Loại bỏ các mục có TaiChinhDuyet = 0 (Khoa đã được filter ở SQL WHERE)
        .map(async (item) => {
          const {
            id_Gvm,
            DienThoai,
            Email,
            MaSoThue,
            HoTen,
            NgaySinh,
            HocVi,
            ChucVu,
            HSL,
            CCCD,
            NgayCapCCCD,
            NoiCapCCCD,
            DiaChi,
            STK,
            NganHang,
            NgayBatDau,
            NgayKetThuc,
            KiHoc,
            TongSoTiet, // Lấy cột tổng số tiết đã tính từ SQL
            QuyChuan,
            Dot,
            NamHoc,
            MaPhongBan,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            GioiTinh,
            he_dao_tao,
            NoiCongTac,
            MaBoMon,
            DonGia,
          } = item;

          const DanhXung = getDanhXung(GioiTinh);
          // const getDanhXung = (GioiTinh) => {
          //   return GioiTinh === "Nam" ? "Ông" : GioiTinh === "Nữ" ? "Bà" : "";
          // };
          let SoTiet = TongSoTiet || 0; // Nếu QuyChuan không có thì để 0
          let SoTien = (TongSoTiet || 0) * DonGia; // Tính toán số tiền

          let TruThue = 0;
          if (SoTien > 2000000) {
            TruThue = Math.round(SoTien * 0.1); // Giả định thuế suất 10%
          }
          const ThucNhan = SoTien - TruThue;

          return [
            id_Gvm,
            DienThoai,
            Email,
            MaSoThue,
            DanhXung,
            HoTen,
            NgaySinh,
            HocVi,
            ChucVu,
            HSL,
            CCCD,
            NgayCapCCCD,
            NoiCapCCCD,
            DiaChi,
            STK,
            NganHang,
            NgayBatDau,
            NgayKetThuc,
            KiHoc,
            SoTiet,
            SoTien,
            TruThue,
            ThucNhan,
            Dot,
            NamHoc,
            MaPhongBan,
            MaBoMon,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            he_dao_tao,
            NoiCongTac,
          ];
        })
    );

    // Định nghĩa câu lệnh chèn
    const queryInsert = `
      INSERT INTO hopdonggvmoi (
        id_Gvm, DienThoai, Email, MaSoThue, DanhXung, HoTen, NgaySinh, HocVi, ChucVu, HSL, CCCD, NgayCap, NoiCapCCCD,
        DiaChi, STK, NganHang, NgayBatDau, NgayKetThuc, KiHoc, SoTiet, SoTien, TruThue, ThucNhan,
        Dot, NamHoc, MaPhongBan, MaBoMon, KhoaDuyet, DaoTaoDuyet, TaiChinhDuyet, he_dao_tao, NoiCongTac
      ) VALUES ?;
    `;

    // Thực hiện câu lệnh chèn
    if (insertValues.length > 0) {
      await connection.query(queryInsert, [insertValues]);
    }

    // Trả về kết quả thành công
    return insertValues.length;
  } catch (err) {
    throw err;
  }
};

const getGvmList = async (req, res) => {
  const query = `SELECT * FROM gvmoi`;

  try {
    const [data] = await pool.query(query);
    return data;
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Đã xảy ra lỗi trong quá trình lấy dữ liệu." });
  }
};

const getNvList = async (req, res) => {
  const query = `SELECT * FROM nhanvien`;

  try {
    const [data] = await pool.query(query);
    return data;
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Đã xảy ra lỗi trong quá trình lấy dữ liệu." });
  }
};

const getHocPhanList = async (req, res) => {
  const query = `SELECT TenHocPhan FROM hocphan`;

  try {
    const [data] = await pool.query(query);
    return data;
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Đã xảy ra lỗi trong quá trình lấy dữ liệu." });
  }
};

/**
 * ⚠️ LƯU Ý KIẾN TRÚC LEGACY (RAW SQL IN CONTROLLER) ⚠️
 * 
 * 1. Hàm này thuộc luồng nghiệp vụ cũ, KHÔNG tuân thủ mô hình Controller -> Service -> Repository.
 * 2. Mặc dù có gọi đến `giangDayService` từ thư mục `save_moigiang`, nhưng service đó CHỈ dùng để 
 *    transform/map dữ liệu (như hàm `processQuyChuanData`, `transformGiangDayData`).
 * 3. TUYỆT ĐỐI KHÔNG tìm kiếm logic DB trong `repositories/vuotgioDuKien/giangDay.repo.js` vì nó 
 *    là "dead code" (không hề được sử dụng).
 * 4. Hành động lưu DB (INSERT INTO giangday) đang được viết HARD-CODE (bằng raw SQL pool.query) 
 *    trực tiếp ngay bên trong hàm controller này!
 */

const insertGiangDay = async (
  req,
  res,
  gvmList,
  hocPhanList,
  daDuyetHetArray,
  connection
) => {
  const { dot, ki, namHoc } = req.body;

  const query = `
    SELECT *
    FROM quychuan qc
    WHERE qc.DaLuu = 0 AND Dot = ? AND KiHoc = ? AND NamHoc = ? AND MoiGiang = 1
  `;

  const value = [dot, ki, namHoc];

  try {
    const [quychuanRows] = await connection.query(query, value);

    const giangDayService = require("../services/save_moigiang/giangDay.service");
    // nvList truyền rỗng vì quá trình join sẽ dùng gvmList cho MoiGiang = 1
    const mergedArray = giangDayService.processQuyChuanData(quychuanRows, [], gvmList, true);

    const insertValues = giangDayService.transformGiangDayData(mergedArray, gvmList, daDuyetHetArray, true);

    // Kiểm tra xem có dữ liệu để chèn không
    if (insertValues.length === 0) {
      return 0;
    }

    // Định nghĩa câu lệnh chèn
    const queryInsert = `
      INSERT INTO giangday (
        GiangVien, SoTC, TenHocPhan, id_User, id_Gvm, LenLop, SoTietCTDT, HeSoT7CN, SoSV, HeSoLopDong, 
        QuyChuan, HocKy, NamHoc, MaHocPhan, Lop, Dot, Khoa, BoMon, he_dao_tao, isHdChinh, DoiTuong
      ) VALUES ?;
    `;

    // Thực hiện câu lệnh chèn
    await connection.query(queryInsert, [insertValues]);
    // Trả về kết quả thành công
    return insertValues.length;
  } catch (err) {
    throw err;
  }
};


/**
 * ⚠️ LƯU Ý KIẾN TRÚC LEGACY (RAW SQL IN CONTROLLER) ⚠️
 * 
 * 1. Hàm này thuộc luồng nghiệp vụ cũ, KHÔNG tuân thủ mô hình Controller -> Service -> Repository.
 * 2. Mặc dù có gọi đến `giangDayService` từ thư mục `save_moigiang`, nhưng service đó CHỈ dùng để 
 *    transform/map dữ liệu (như hàm `processQuyChuanData`, `transformGiangDayData`).
 * 3. TUYỆT ĐỐI KHÔNG tìm kiếm logic DB trong `repositories/vuotgioDuKien/giangDay.repo.js` vì nó 
 *    là "dead code" (không hề được sử dụng).
 * 4. Hành động lưu DB (INSERT INTO giangday) đang được viết HARD-CODE (bằng raw SQL pool.query) 
 *    trực tiếp ngay bên trong hàm controller này!
 */
const insertGiangDay2 = async (
  req,
  res,
  nvList,
  gvmList,
  hocPhanList,
  daDuyetHetArray,
  connection
) => {
  const { dot, ki, namHoc } = req.body;

  const query = `
    SELECT *
    FROM quychuan qc
    WHERE qc.DaLuu = 0 AND Dot = ? AND KiHoc = ? AND NamHoc = ? AND MoiGiang = 0 
  `;

  const value = [dot, ki, namHoc];

  try {
    const [quychuanRows] = await connection.query(query, value);

    const giangDayService = require("../services/save_moigiang/giangDay.service");
    const mergedArray = giangDayService.processQuyChuanData(quychuanRows, nvList, gvmList, false);

    const insertValues = giangDayService.transformGiangDayData(mergedArray, gvmList, daDuyetHetArray, false);

    // Kiểm tra xem có dữ liệu để chèn không
    if (insertValues.length === 0) {
      return 0;
    }

    // Định nghĩa câu lệnh chèn
    const queryInsert = `
      INSERT INTO giangday (
        GiangVien, SoTC, TenHocPhan, id_User, id_Gvm, LenLop, SoTietCTDT, HeSoT7CN, SoSV, HeSoLopDong, 
        QuyChuan, HocKy, NamHoc, MaHocPhan, Lop, Dot, Khoa, BoMon, he_dao_tao, isHdChinh, DoiTuong
      ) VALUES ?;
    `;

    // Thực hiện câu lệnh chèn
    await connection.query(queryInsert, [insertValues]);
    // Trả về kết quả thành công
    return insertValues.length;
  } catch (err) {
    throw err;
  }
};

const saveHopDongGvmSauDaiHoc = async (req, res, daDuyetHetArray, connection) => {
  const { dot, ki, namHoc } = req.body;

  // Lưu hệ sau đại học
  const query = `
SELECT
    qc.Khoa, qc.he_dao_tao, qc.Dot, qc.KiHoc, qc.NamHoc, qc.KhoaDuyet, qc.DaoTaoDuyet, qc.TaiChinhDuyet, qc.DaLuu,
    gv.id_Gvm, gv.DienThoai, gv.Email, gv.MaSoThue, gv.HoTen, gv.NgaySinh,
    gv.HocVi, gv.ChucVu, gv.HSL, gv.CCCD, gv.NgayCapCCCD, gv.NoiCapCCCD,
    gv.DiaChi, gv.STK, gv.NganHang, gv.MaPhongBan, gv.GioiTinh, gv.NoiCongTac, gv.MonGiangDayChinh AS MaBoMon,
    SUM(
        ROUND(
            CASE 
                WHEN qc.GiaoVienGiangDay LIKE '%,%' THEN qc.QuyChuan * 0.7
                ELSE qc.QuyChuan * 1
            END, 2)
    ) AS TongSoTiet,
    MIN(qc.NgayBatDau) AS NgayBatDau,
    MAX(qc.NgayKetThuc) AS NgayKetThuc,
    ${DON_GIA_EXPR('qc', 'Khoa')} AS DonGia
FROM
    quychuan qc
JOIN
    gvmoi gv ON TRIM(SUBSTRING_INDEX(qc.GiaoVienGiangDay, ',' , -1)) = gv.HoTen
WHERE
    qc.DaLuu = 0 AND qc.Dot = ? AND qc.KiHoc = ? AND qc.NamHoc = ? AND qc.MoiGiang = 1
    AND gv.isQuanDoi != 1
    AND qc.he_dao_tao in (select id from he_dao_tao where cap_do > 1)  
GROUP BY
    qc.Khoa, gv.MaPhongBan, qc.he_dao_tao, qc.Dot, qc.KiHoc, qc.NamHoc, qc.KhoaDuyet, qc.DaoTaoDuyet, qc.TaiChinhDuyet, qc.DaLuu,
    gv.id_Gvm, gv.DienThoai, gv.Email, gv.MaSoThue, gv.HoTen, gv.NgaySinh,
    gv.HocVi, gv.ChucVu, gv.HSL, gv.CCCD, gv.NgayCapCCCD, gv.NoiCapCCCD,
    gv.DiaChi, gv.STK, gv.NganHang, gv.MaPhongBan, gv.GioiTinh, gv.NoiCongTac, gv.MonGiangDayChinh;
`;

  const value = [dot, ki, namHoc];

  try {
    const [dataJoin] = await connection.query(query, value);

    // Kiểm tra xem có dữ liệu không
    if (!dataJoin || dataJoin.length === 0) {
      console.log("Không có dữ liệu hợp đồng");
      return 0;
    }

    const insertValues = await Promise.all(
      dataJoin
        .filter(
          (item) =>
            item.TaiChinhDuyet != 0 &&
            item.DaLuu == 0 &&
            daDuyetHetArray.includes(item.Khoa) // Kiểm tra sự tồn tại trong mảng
        ) // Loại bỏ các mục có TaiChinhDuyet = 0
        .map(async (item) => {
          const {
            id_Gvm,
            DienThoai,
            Email,
            MaSoThue,
            HoTen,
            NgaySinh,
            HocVi,
            ChucVu,
            HSL,
            CCCD,
            NgayCapCCCD,
            NoiCapCCCD,
            DiaChi,
            STK,
            NganHang,
            NgayBatDau,
            NgayKetThuc,
            KiHoc,
            TongSoTiet, // Lấy cột tổng số tiết đã tính từ SQL
            QuyChuan,
            Dot,
            NamHoc,
            MaPhongBan,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            GioiTinh,
            he_dao_tao,
            NoiCongTac,
            MaBoMon,
            DonGia,
          } = item;

          const DanhXung = getDanhXung(GioiTinh);
          // const getDanhXung = (GioiTinh) => {
          //   return GioiTinh === "Nam" ? "Ông" : GioiTinh === "Nữ" ? "Bà" : "";
          // };
          let SoTiet = TongSoTiet || 0; // Nếu QuyChuan không có thì để 0
          let SoTien = (TongSoTiet || 0) * DonGia; // Tính toán số tiền
          let TruThue = 0; // Giả định không thu thuế

          if (SoTien > 2000000) {
            TruThue = SoTien * 0.1; // Giả định không thu thuế
          }
          let ThucNhan = SoTien - TruThue;

          return [
            id_Gvm,
            DienThoai,
            Email,
            MaSoThue,
            DanhXung,
            HoTen,
            NgaySinh,
            HocVi,
            ChucVu,
            HSL,
            CCCD,
            NgayCapCCCD,
            NoiCapCCCD,
            DiaChi,
            STK,
            NganHang,
            NgayBatDau,
            NgayKetThuc,
            KiHoc,
            SoTiet,
            SoTien,
            TruThue,
            ThucNhan,
            Dot,
            NamHoc,
            MaPhongBan,
            MaBoMon,
            KhoaDuyet,
            DaoTaoDuyet,
            TaiChinhDuyet,
            he_dao_tao,
            NoiCongTac,
          ];
        })
    );

    // Định nghĩa câu lệnh chèn
    const queryInsert = `
      INSERT INTO hopdonggvmoi (
        id_Gvm, DienThoai, Email, MaSoThue, DanhXung, HoTen, NgaySinh, HocVi, ChucVu, HSL, CCCD, NgayCap, NoiCapCCCD,
        DiaChi, STK, NganHang, NgayBatDau, NgayKetThuc, KiHoc, SoTiet, SoTien, TruThue, ThucNhan,
        Dot, NamHoc, MaPhongBan, MaBoMon, KhoaDuyet, DaoTaoDuyet, TaiChinhDuyet, he_dao_tao, NoiCongTac
      ) VALUES ?;
    `;

    // Thực hiện câu lệnh chèn
    if (insertValues.length > 0) {
      await connection.query(queryInsert, [insertValues]);
    }

    // Trả về kết quả thành công
    return insertValues.length;
  } catch (err) {
    throw err;
  }
};

const submitData2 = async (req, res) => {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const gvmList = await getGvmList(req, res);
    const nvList = await getNvList(req, res);
    const hocPhanList = await getHocPhanList(req, res);
    const { dot, ki, namHoc } = req.body;
    const daDuyetHet = await TaiChinhCheckAll(dot, ki, namHoc);
    const daDuyetHetArray = daDuyetHet.split(",").filter((item) => item !== ""); // Chuyển đổi thành mảng và loại bỏ phần tử rỗng

    if (daDuyetHetArray.length === 0) {
      await connection.rollback();
      return res.json({ message: "Không có khoa nào được duyệt toàn bộ." });
    }

    // Thực hiện các cập nhật và thêm dữ liệu song song
    const results = await Promise.all([
      saveDataGvmDongHocPhi(req, res, daDuyetHetArray, connection), // Hợp đồng hệ đóng học phí
      //saveDataGvmMatMa(req, res, daDuyetHetArray, connection), // Hợp đồng hệ mật mã
      saveHopDongGvmSauDaiHoc(req, res, daDuyetHetArray, connection), // Hợp đồng sau đại học
      insertGiangDay2(req, res, nvList, gvmList, hocPhanList, daDuyetHetArray, connection), // Lưu các lớp cơ hữu vào bảng giảng dạy
      insertGiangDay(req, res, gvmList, hocPhanList, daDuyetHetArray, connection), // Lưu các lớp mời giảng vào bảng giảng dạy
    ]);

    const totalInserted = results.reduce((acc, curr) => acc + (curr || 0), 0);

    if (totalInserted === 0) {
      await connection.commit();
      return res.json({ message: "Dữ liệu đã được cập nhật đầy đủ (không có dữ liệu mới để lưu)." });
    } else {
      const DaLuu = 1;
      const placeholders = daDuyetHetArray.map(() => "?").join(", ");
      const updateQuery = `UPDATE quychuan SET DaLuu = ? WHERE Dot = ? and KiHoc = ? and NamHoc = ? AND Khoa IN (${placeholders});`;
      await connection.query(updateQuery, [
        DaLuu,
        dot,
        ki,
        namHoc,
        ...daDuyetHetArray,
      ]);
    }

    await connection.commit();

    // Chỉ trả về dữ liệu
    res.json({
      success: true,
      message: "Lưu dữ liệu thành công toàn bộ!",
      insertedCount: totalInserted
    });
  } catch (error) {
    if (connection) await connection.rollback();

    console.error("Lỗi trong submitData2:", error);

    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        success: false,
        message: `Thất bại: Phát hiện trùng lặp dữ liệu lớp học.<br>Chi tiết kỹ thuật: ${error.sqlMessage}`
      });
    }

    return res.status(500).json({
      success: false,
      message: `Lỗi hệ thống trong quá trình lưu.<br>Chi tiết kỹ thuật: ${error.message || error.sqlMessage || error.toString()}`
    });
  } finally {
    if (connection) connection.release();
  }
};

const unsaveAll = async (req, res) => {
  const { dot, ki, namHoc } = req.body;

  try {
    const updateQuery = `
      UPDATE quychuan
      SET TaiChinhDuyet = 0, daluu = 0
      WHERE Dot = ? AND KiHoc = ? AND NamHoc = ?;
    `;

    const delGiangDayQuery = `
      DELETE FROM giangday
      WHERE Dot = ? AND HocKy = ? AND NamHoc = ?;
    `;

    const delHopDongQuery = `
      DELETE FROM hopdonggvmoi
      WHERE Dot = ? AND KiHoc = ? AND NamHoc = ?;
    `;

    await pool.query(updateQuery, [dot, ki, namHoc]);
    await pool.query(delGiangDayQuery, [dot, ki, namHoc]);
    await pool.query(delHopDongQuery, [dot, ki, namHoc]);

    return res.status(200).json({ success: true, message: "Bỏ lưu thành công." });

  } catch (error) {
    console.error("Lỗi khi bỏ duyệt mời giảng:", error);
    return res.status(500).json({ error: "Đã xảy ra lỗi khi bỏ duyệt." });
  }
}

module.exports = {
  handleUploadAndRender,
  importJSONToDB,
  importTableQC,
  importTableTam,
  checkFile,
  deleteFile,
  updateChecked,
  saveDataGvmDongHocPhi,
  submitData2,
  updateQC,
  capNhatTen_BoMon,
  checkDataQC,
  phongBanDuyet,
  updateBanHanh,
  updateDateAll,
  unsaveAll,

  // Debug endpoint để kiểm tra session
  checkSession: (req, res) => {
    console.log("Full Session Info:", req.session);
    return res.json({
      sessionInfo: req.session,
      userInfo: req.session?.userInfo || "No userInfo in session",
      userId: req.session?.userInfo?.ID || "No ID in userInfo",
      userName:
        req.session?.userInfo?.TenNhanVien || "No TenNhanVien in userInfo",
    });
  },
};
