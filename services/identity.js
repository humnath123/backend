const crypto = require('crypto');

/**
 * Digital donor identity.
 *
 * The donor card already carries a QR code that encodes a URL. Anyone can edit a
 * URL, so the payload is signed with HMAC-SHA256 using the server secret: a scan
 * either verifies or it does not. No personal data travels in the signature —
 * only the donor id and an expiry.
 */

const TTL_DAYS = 365;

/**
 * @param {number} donorId
 * @param {{ ttlDays?: number }} [options]
 * @returns {{ payload: string, signature: string, expiresAt: string }}
 */
function signDonorId(donorId, { ttlDays = TTL_DAYS } = {}) {
  const secret = process.env.IDENTITY_SIGNING_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    const err = new Error('Server is missing a signing secret');
    err.status = 500;
    throw err;
  }

  const expiresAt = new Date(Date.now() + ttlDays * 864e5);
  const payload = `DONOR:${donorId}:${Math.floor(expiresAt.getTime() / 1000)}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32);

  return { payload, signature, expiresAt: expiresAt.toISOString() };
}

/**
 * @param {string} payload "DONOR:<id>:<unix seconds>"
 * @param {string} signature
 * @returns {{ valid: boolean, donorId: number|null, reason?: string }}
 */
function verifyDonorId(payload, signature) {
  const secret = process.env.IDENTITY_SIGNING_SECRET || process.env.JWT_SECRET;
  if (!secret || !payload || !signature) {
    return { valid: false, donorId: null, reason: 'Missing payload or signature' };
  }

  const parts = String(payload).split(':');
  if (parts.length !== 3 || parts[0] !== 'DONOR') {
    return { valid: false, donorId: null, reason: 'Malformed payload' };
  }

  const donorId = parseInt(parts[1], 10);
  const expiresAt = parseInt(parts[2], 10);
  if (!Number.isInteger(donorId) || !Number.isInteger(expiresAt)) {
    return { valid: false, donorId: null, reason: 'Malformed payload' };
  }

  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32);

  // Constant-time compare so the signature cannot be probed byte by byte.
  const given = Buffer.from(String(signature));
  const want = Buffer.from(expected);
  const matches = given.length === want.length && crypto.timingSafeEqual(given, want);

  if (!matches) return { valid: false, donorId, reason: 'Signature does not match' };
  if (expiresAt * 1000 < Date.now()) return { valid: false, donorId, reason: 'Signature expired' };

  return { valid: true, donorId };
}

module.exports = { signDonorId, verifyDonorId, TTL_DAYS };
