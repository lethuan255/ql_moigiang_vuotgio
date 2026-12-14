"use strict";

const crypto = require("crypto");
require("dotenv").config();

function resolveSecret(envName) {
  const configured = process.env[envName];
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  // Never fall back to static guessable strings like "your-secret-key".
  // Generate an ephemeral per-process secret so tokens cannot be forged.
  console.warn(`[SECURITY] ${envName} is not set; using ephemeral process secret.`);
  return crypto.randomBytes(32).toString("hex");
}

const JWT_SECRET = resolveSecret("JWT_SECRET");
const JWT_REFRESH_SECRET = resolveSecret("JWT_REFRESH_SECRET");
const SESSION_SECRET = resolveSecret("SESSION_SECRET");

module.exports = {
  JWT_SECRET,
  JWT_REFRESH_SECRET,
  SESSION_SECRET,
};
