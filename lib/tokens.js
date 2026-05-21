// lib/tokens.js
// Secure-token helpers for per-student profile links.
const crypto = require('crypto');

/**
 * Generate a URL-safe random token for a per-student secure link.
 *
 * 16 random bytes encoded as base64url — 22 characters, ~128 bits of entropy.
 * That is unguessable in practice and safe to drop straight into a URL path
 * (base64url uses only [A-Za-z0-9_-], so no escaping is needed).
 *
 * @returns {string} a fresh random token.
 */
function generateToken() {
  return crypto.randomBytes(16).toString('base64url');
}

module.exports = { generateToken };
