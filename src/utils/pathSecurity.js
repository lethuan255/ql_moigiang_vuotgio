"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_GVM_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".jfif",
  ".webp",
  ".pdf",
  ".doc",
  ".docx",
]);

const DANGEROUS_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".jsx",
  ".tsx",
  ".ejs",
  ".ejsx",
  ".ejs2",
  ".pug",
  ".hbs",
  ".tpl",
  ".html",
  ".htm",
  ".htmll",
  ".svg",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".bat",
  ".cmd",
  ".exe",
  ".dll",
  ".so",
  ".msi",
  ".bin",
  ".php",
  ".py",
  ".rb",
  ".pl",
  ".jar",
  ".jsp",
  ".asp",
  ".aspx",
  ".sql",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".pem",
  ".key",
  ".htaccess",
]);

const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

/**
 * Ensures no existing directory or file between baseDir and targetPath is a symbolic link.
 * @param {string} resolvedBase
 * @param {string} resolvedTarget
 */
function assertNoSymlinksUnderBase(resolvedBase, resolvedTarget) {
  const relative = path.relative(resolvedBase, resolvedTarget);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path escapes base directory");
  }

  let current = resolvedBase;
  if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
    throw new Error("Base directory cannot be a symbolic link");
  }

  const parts = relative.split(path.sep).filter(Boolean);
  for (const part of parts) {
    current = path.join(current, part);
    if (fs.existsSync(current)) {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error(`Symbolic link is not allowed in path: ${part}`);
      }
    }
  }
}

/**
 * Resolves a relative path safely inside baseDir, preventing path traversal and symlink escapes.
 * @param {string} baseDir
 * @param {string} rawRelativePath
 * @param {{ allowDirectoryTrailingSlash?: boolean }} [options]
 * @returns {string}
 */
function resolveSafeChildPath(baseDir, rawRelativePath, options = {}) {
  if (typeof rawRelativePath !== "string" || rawRelativePath.length === 0) {
    throw new Error("Invalid relative path");
  }
  if (rawRelativePath.includes("\0") || CONTROL_CHAR_REGEX.test(rawRelativePath)) {
    throw new Error("Path contains invalid control characters");
  }

  let normalized = rawRelativePath.replace(/\\/g, "/");
  if (options.allowDirectoryTrailingSlash) {
    normalized = normalized.replace(/\/+$/, "");
  }

  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error("Absolute or drive-prefixed paths are not allowed");
  }

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".." || segment.includes(":")) {
      throw new Error(`Unsafe path segment: ${segment}`);
    }
  }

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const expectedPrefix = resolvedBase.endsWith(path.sep)
    ? resolvedBase
    : resolvedBase + path.sep;

  if (!resolvedTarget.startsWith(expectedPrefix)) {
    throw new Error("Resolved path escapes base directory");
  }

  assertNoSymlinksUnderBase(resolvedBase, resolvedTarget);
  return resolvedTarget;
}

/**
 * Validates that fileName is a single safe basename and resolves it inside baseDir.
 * @param {string} baseDir
 * @param {string} fileName
 * @returns {string}
 */
function resolveSafeFileName(baseDir, fileName) {
  if (typeof fileName !== "string" || fileName.length === 0) {
    throw new Error("Invalid filename");
  }
  if (fileName !== fileName.trim() || fileName.endsWith(".")) {
    throw new Error("Filename has invalid leading/trailing characters");
  }
  if (
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("\0") ||
    fileName.includes(":") ||
    CONTROL_CHAR_REGEX.test(fileName)
  ) {
    throw new Error("Filename contains forbidden path characters");
  }
  if (fileName === "." || fileName === ".." || path.basename(fileName) !== fileName) {
    throw new Error("Filename is not a valid single segment");
  }

  return resolveSafeChildPath(baseDir, fileName);
}

/**
 * Validates a single user-supplied path segment (e.g., Khoa, BoMon, HoTen).
 * @param {string} segment
 * @param {string} [label]
 * @returns {string}
 */
function assertSafePathSegment(segment, label = "segment") {
  if (typeof segment !== "string") {
    throw new Error(`Invalid ${label}`);
  }
  const trimmed = segment.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes(":") ||
    CONTROL_CHAR_REGEX.test(trimmed)
  ) {
    throw new Error(`Unsafe ${label}`);
  }
  return trimmed;
}

/**
 * Checks whether filename has an allowed, non-dangerous extension and no trailing whitespace/dots.
 * @param {string} filename
 * @param {Set<string>} allowedExtensions Lowercase extensions with leading dot (e.g. '.docx')
 * @returns {boolean}
 */
function hasAllowedExtension(filename, allowedExtensions) {
  if (typeof filename !== "string" || filename.length === 0) {
    return false;
  }
  if (filename !== filename.trim() || filename.endsWith(".") || CONTROL_CHAR_REGEX.test(filename)) {
    return false;
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ext || ext === "." || DANGEROUS_EXTENSIONS.has(ext)) {
    return false;
  }
  return allowedExtensions.has(ext);
}

/**
 * Returns the safe set of allowed GVM document/image extensions.
 * @returns {Set<string>}
 */
function getAllowedGvmExtensions() {
  const raw = process.env.ALLOWED_FILE_EXTENSIONS;
  if (!raw) {
    return new Set(DEFAULT_GVM_EXTENSIONS);
  }
  const parsed = new Set();
  for (const item of raw.split(",")) {
    const clean = item.trim().toLowerCase();
    if (!clean) continue;
    const withDot = clean.startsWith(".") ? clean : `.${clean}`;
    if (!DANGEROUS_EXTENSIONS.has(withDot)) {
      parsed.add(withDot);
    }
  }
  return parsed.size > 0 ? parsed : new Set(DEFAULT_GVM_EXTENSIONS);
}

/**
 * Moves an uploaded temp file to destPath safely, falling back to copy+unlink across devices (EXDEV).
 * @param {string} srcPath
 * @param {string} destPath
 * @returns {Promise<void>}
 */
async function moveUploadedFile(srcPath, destPath) {
  try {
    await fs.promises.rename(srcPath, destPath);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      await fs.promises.copyFile(srcPath, destPath);
      await fs.promises.unlink(srcPath);
    } else {
      throw err;
    }
  }
}

/**
 * Safely resolves a guest lecturer directory inside <rootDir>/Giang_Vien_Moi.
 * @param {string} rootDir
 * @param {string} khoa
 * @param {string} boMon
 * @param {string} hoTen
 * @returns {string}
 */
function resolveGvmFolder(rootDir, khoa, boMon, hoTen) {
  const gvmRoot = path.resolve(rootDir, "Giang_Vien_Moi");
  const safeKhoa = assertSafePathSegment(khoa || "unknown-dept", "Khoa");
  const safeBoMon = assertSafePathSegment(boMon || "unknown-subject", "BoMon");
  const safeHoTen = assertSafePathSegment(hoTen || "unknown-user", "HoTen");
  return resolveSafeChildPath(gvmRoot, `${safeKhoa}/${safeBoMon}/${safeHoTen}`);
}

module.exports = {
  DEFAULT_GVM_EXTENSIONS,
  DANGEROUS_EXTENSIONS,
  assertNoSymlinksUnderBase,
  resolveSafeChildPath,
  resolveSafeFileName,
  assertSafePathSegment,
  hasAllowedExtension,
  getAllowedGvmExtensions,
  moveUploadedFile,
  resolveGvmFolder,
};
