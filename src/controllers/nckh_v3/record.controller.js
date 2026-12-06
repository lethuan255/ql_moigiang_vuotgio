const recordService = require("../../services/nckh_v3/record.service");
const permissionService = require("../../services/nckh_v3/permission.service");

const canEditNckh = (req) => permissionService.canEdit(req.session);

const list = async (req, res) => {
  try {
    let { namHoc, khoaId = "ALL" } = req.query;

    const isKhoa = req.session?.isKhoa;
    const maPhongBan = req.session?.MaPhongBan;

    // Enforce backend access control: 
    // Faculty users (isKhoa = 1) can ONLY view their own department's data.
    if ((isKhoa === 1 || isKhoa === "1") && maPhongBan) {
      khoaId = maPhongBan;
    }

    const data = await recordService.list(namHoc, khoaId);
    res.json({ success: true, data });
  } catch (error) {
    console.error("[NCKH V3] list unified error:", error);
    res.status(400).json({ success: false, message: error.message || "Không thể lấy danh sách" });
  }
};

const detail = async (req, res) => {
  try {
    const data = await recordService.detail(req.params.id);
    if (!data) {
      return res.status(404).json({ success: false, message: "Không tìm thấy công trình" });
    }

    res.json({ success: true, data });
  } catch (error) {
    console.error("[NCKH V3] detail unified error:", error);
    res.status(500).json({ success: false, message: error.message || "Không thể lấy chi tiết" });
  }
};

const remove = async (req, res) => {
  try {
    if (!permissionService.canDelete(req.session)) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền xóa dữ liệu NCKH" });
    }
    const userContext = {
      userId: req.session?.userId || 1,
      userName: req.session?.TenNhanVien || req.session?.username || "ADMIN",
    };
    const result = await recordService.removeRecord(req.params.id, userContext);
    res.json({ success: true, message: "Xóa công trình thành công", data: result });
  } catch (error) {
    console.error("[NCKH V3] remove unified error:", error);
    res.status(400).json({ success: false, message: error.message || "Không thể xóa công trình" });
  }
};

const approveKhoa = async (req, res) => {
  try {
    if (!permissionService.canApproveKhoa(req.session)) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền duyệt cấp Khoa" });
    }
    const data = await recordService.updateKhoaApproval(req.params.id, req.body.khoaDuyet);
    res.json({ success: true, message: "Cập nhật duyệt khoa thành công", data });
  } catch (error) {
    console.error("[NCKH V3] approveKhoa unified error:", error);
    res.status(400).json({ success: false, message: error.message || "Không thể cập nhật duyệt khoa" });
  }
};

const approveVien = async (req, res) => {
  try {
    if (!permissionService.canApproveVien(req.session)) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền duyệt cấp Viện" });
    }
    const data = await recordService.updateVienApproval(req.params.id, req.body.vienNcDuyet);
    res.json({ success: true, message: "Cập nhật duyệt viện thành công", data });
  } catch (error) {
    console.error("[NCKH V3] approveVien unified error:", error);
    res.status(400).json({ success: false, message: error.message || "Không thể cập nhật duyệt viện" });
  }
};

const getFilters = async (_req, res) => {
  try {
    const data = await recordService.getFilters();
    res.json({ success: true, data });
  } catch (error) {
    console.error("[NCKH V3] getFilters unified error:", error);
    res.status(500).json({ success: false, message: error.message || "Không thể lấy bộ lọc" });
  }
};

const bulkApprovals = async (req, res) => {
  try {
    const canKhoa = permissionService.canApproveKhoa(req.session);
    const canVien = permissionService.canApproveVien(req.session);

    if (!canKhoa && !canVien) {
      return res.status(403).json({ success: false, message: "Bạn không có quyền duyệt dữ liệu NCKH" });
    }

    const { updates } = req.body;
    if (Array.isArray(updates)) {
      for (const item of updates) {
        if (!item || typeof item !== "object") continue;

        const hasVien = item.vienNcDuyet !== undefined;
        const hasKhoa = item.khoaDuyet !== undefined;

        if (hasVien && !canVien) {
          return res.status(403).json({ success: false, message: "Bạn không có quyền duyệt cấp Viện" });
        }

        // Viện bỏ duyệt (0) được phép kèm reset khoaDuyet = 0; mọi thao tác khoaDuyet khác cần quyền Khoa.
        const isVienUnapproveReset = hasVien && Number(item.vienNcDuyet) === 0 && Number(item.khoaDuyet) === 0;
        if (hasKhoa && !isVienUnapproveReset && !canKhoa) {
          return res.status(403).json({ success: false, message: "Bạn không có quyền duyệt cấp Khoa" });
        }
      }
    }

    const result = await recordService.updateBulkApprovals(updates);
    res.json({ success: true, message: result.message, data: result });
  } catch (error) {
    console.error("[NCKH V3] bulkApprovals error:", error);
    res.status(400).json({ success: false, message: error.message || "Không thể cập nhật duyệt" });
  }
};

module.exports = {
  list,
  detail,
  remove,
  approveKhoa,
  approveVien,
  bulkApprovals,
  getFilters,
  canEditNckh,
};
