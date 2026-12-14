const express = require("express");
const { upload, backupAndDownload, listBackupFiles, addToDatabase, executeSQLQuery } = require("../controllers/backupController");
const { requireAdminRole, requireDaoTaoOrAdmin } = require("../middlewares/adminRoleMiddleware");

const router = express.Router();
router.get("/backup", requireDaoTaoOrAdmin, backupAndDownload);
router.get("/uploadBackup", requireAdminRole, (req, res) => {
    res.render("adminBackup")});
router.get("/list-backups", requireAdminRole, listBackupFiles);

// [DEPRECATED] Reset database đã bị vô hiệu hóa
router.post("/reset-database", requireAdminRole, (req, res) => {
    res.status(410).json({ success: false, message: "⚠️ Chức năng Reset Database đã bị deprecated và không còn khả dụng." });
});
router.post("/addtodatabase", requireAdminRole, (req, res, next) => {
    upload.single("file")(req, res, (err) => {
        if (err) {
            return res.status(400).json({ success: false, message: err.message || "Lỗi upload file SQL!" });
        }
        next();
    });
}, addToDatabase);
router.post("/executesql", requireAdminRole, executeSQLQuery);

module.exports = router;
