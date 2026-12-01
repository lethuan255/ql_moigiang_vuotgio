const detailStatsService = require("../../services/nckh_v3/detailStats.service");
const { STATS_SCOPE } = require("../../config/nckh_v3/statsScope");
const { NCKH_TYPE_OPTIONS, resolveSelectedType } = require("../../config/nckh_v3/types");

const createDetailStatsController = (scope = STATS_SCOPE.OFFICIAL) => {
  const renderPage = (req, res) => {
    const selectedType = resolveSelectedType(req.query.type);
    res.render("nckh_v3/stats_detail.ejs", {
      statsScope: scope,
      typeOptions: NCKH_TYPE_OPTIONS,
      selectedType,
    });
  };

  const getFilters = async (_req, res) => {
    try {
      const data = await detailStatsService.getFilters();
      res.json({ success: true, data });
    } catch (error) {
      console.error("[NCKH V3] detail stats filters error:", error);
      res.status(500).json({ success: false, message: error.message || "Không thể lấy bộ lọc" });
    }
  };

  const list = async (req, res) => {
    try {
      const {
        namHoc,
        namHocFrom,
        namHocTo,
        type = "de-tai-du-an",
        khoaId = "ALL",
        lecturerId = "",
        keyword = "",
      } = req.query;

      const data = await detailStatsService.getDetailRecords({
        namHoc: namHoc || namHocFrom,
        namHocFrom,
        namHocTo,
        type,
        khoaId,
        lecturerId,
        keyword,
        scope,
      });

      res.json({ success: true, data });
    } catch (error) {
      console.error("[NCKH V3] detail stats list error:", error);
      res.status(400).json({ success: false, message: error.message || "Không thể lấy thống kê chi tiết" });
    }
  };

  return { renderPage, getFilters, list };
};

module.exports = {
  createDetailStatsController,
};
