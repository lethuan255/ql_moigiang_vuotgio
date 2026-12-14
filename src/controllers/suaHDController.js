const path = require('path');
const fs = require('fs');
const {
    resolveSafeFileName,
    hasAllowedExtension,
    moveUploadedFile,
} = require('../utils/pathSecurity');

const TEMPLATES_DIR = path.resolve(__dirname, '..', 'templates');
const ALLOWED_TEMPLATE_EXTENSIONS = new Set(['.docx']);

// Controller xử lý yêu cầu tải tệp
exports.downloadFile = (req, res) => {
    const fileName = req.params.fileName;
    if (!hasAllowedExtension(fileName, ALLOWED_TEMPLATE_EXTENSIONS)) {
        return res.status(400).send('Tên tệp không hợp lệ');
    }

    let filePath;
    try {
        filePath = resolveSafeFileName(TEMPLATES_DIR, fileName);
    } catch (err) {
        return res.status(400).send('Tên tệp không hợp lệ');
    }

    fs.access(filePath, fs.constants.F_OK, (err) => {
        if (err) {
            return res.status(404).send('Tệp không tìm thấy');
        }

        res.download(filePath, path.basename(filePath), (err) => {
            if (err) {
                console.error('Lỗi khi tải xuống:', err);
                if (!res.headersSent) {
                    res.status(500).send('Có lỗi xảy ra khi tải xuống');
                }
            }
        });
    });
};

// Controller xử lý yêu cầu upload và ghi đè tệp
exports.uploadFile = (req, res) => {
    if (!req.file) {
        return res.status(400).send('Không có tệp nào được gửi!');
    }

    const tempPath = req.file.path;
    const cleanupTemp = () => {
        if (tempPath) {
            fs.unlink(tempPath, () => {});
        }
    };

    if (!hasAllowedExtension(req.file.originalname, ALLOWED_TEMPLATE_EXTENSIONS)) {
        cleanupTemp();
        return res.status(400).send('Chỉ cho phép ghi đè các file mẫu .docx!');
    }

    let filePath;
    try {
        filePath = resolveSafeFileName(TEMPLATES_DIR, req.file.originalname);
    } catch (err) {
        cleanupTemp();
        return res.status(400).send('Tên tệp không hợp lệ!');
    }

    fs.access(filePath, fs.constants.F_OK, async (err) => {
        if (err) {
            cleanupTemp();
            return res.status(400).send('Tên tệp tải lên không trùng với tên tệp đã tồn tại!');
        }

        try {
            await fs.promises.unlink(filePath);
            await moveUploadedFile(tempPath, filePath);
            return res.json({ message: 'Tệp đã được tải lên và ghi đè thành công' });
        } catch (writeErr) {
            console.error('Lỗi khi ghi đè tệp:', writeErr);
            cleanupTemp();
            return res.status(500).send('Có lỗi xảy ra khi ghi đè tệp!');
        }
    });
};