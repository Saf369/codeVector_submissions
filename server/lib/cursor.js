/**
 * Cursor encoding/decoding for keyset pagination.
 *
 * The cursor is an opaque string from the client's perspective.
 * Internally it's a Base64url-encoded JSON object containing the exact
 * values of the sort key columns from the last row the client received:
 *
 *   { created_at: "2026-06-15T10:30:00.000Z", id: "a1b2c3d4-..." }
 *
 * SECURITY / INTEGRITY CONSIDERATIONS:
 *
 *   1. TAMPER DETECTION: The cursor is HMAC-signed using a server-side secret
 *      so clients cannot forge arbitrary positions. The signature is verified
 *      during decoding using a timing-safe equality check.
 *
 *   2. TYPE COERCION: The cursor values are interpolated into parameterized
 *      queries (never string-concatenated), so SQL injection via a tampered
 *      cursor is not possible even without signing.
 *
 *   3. STALE CURSORS: If the row the cursor points to has been deleted, the
 *      keyset WHERE clause still works — it says "give me rows after this
 *      position", not "give me rows after this row". The position in the
 *      sort order is stable even if the anchor row no longer exists.
 *
 *   4. ENCODING: Base64url (no padding) is used so the cursor is safe to
 *      pass as a query parameter without URL-encoding issues.
 */

import crypto from 'crypto';

// UUID v4 regex — validates the format of Supabase/Postgres UUIDs.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SECRET = process.env.CURSOR_SECRET ;

// ─── Encode ────────────────────────────────────────────────────────────────

/**
 * Encode cursor values into an opaque string.
 * @param {string} createdAt  - ISO timestamp of the last row
 * @param {string} id         - UUID of the last row
 * @returns {string}          - Base64url-encoded cursor
 */
export function encodeCursor(createdAt, id) {
  const payload = JSON.stringify({ created_at: createdAt, id });
  const signature = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  
  const payloadB64 = Buffer.from(payload, 'utf-8').toString('base64url');
  
  // Format: payload.signature
  return `${payloadB64}.${signature}`;
}

// ─── Decode ────────────────────────────────────────────────────────────────

/**
 * Decode and validate a cursor string.
 *
 * Returns { created_at, id } on success, or throws a descriptive error.
 * This is intentionally strict — a malformed cursor should fail loudly
 * rather than silently return wrong results.
 *
 * @param {string} cursor - The opaque cursor from the client
 * @returns {{ created_at: string, id: string }}
 */
export function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== 'string') {
    throw new CursorError('Cursor must be a non-empty string');
  }

  const parts = cursor.split('.');
  if (parts.length !== 2) {
    throw new CursorError('Invalid cursor format');
  }

  const [payloadB64, signature] = parts;

  // Restore Base64 padding for decoding
  let base64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) base64 += '=';

  let decoded;
  let payloadStr;
  try {
    payloadStr = Buffer.from(base64, 'base64').toString('utf-8');
    decoded = JSON.parse(payloadStr);
  } catch {
    throw new CursorError('Cursor is not valid Base64-encoded JSON');
  }

  // Verify signature
  const expectedSignature = crypto.createHmac('sha256', SECRET).update(payloadStr).digest('base64url');
  
  // Use timingSafeEqual to prevent timing attacks
  const signatureBuffer = Buffer.from(signature, 'base64url');
  const expectedBuffer = Buffer.from(expectedSignature, 'base64url');
  
  if (signatureBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
    throw new CursorError('Cursor signature is invalid');
  }

  // ── Structural validation ──────────────────────────────────────────────
  if (typeof decoded !== 'object' || decoded === null) {
    throw new CursorError('Decoded cursor is not an object');
  }

  const { created_at, id } = decoded;

  if (typeof created_at !== 'string' || created_at.length === 0) {
    throw new CursorError('Cursor missing or invalid "created_at"');
  }

  if (typeof id !== 'string' || id.length === 0) {
    throw new CursorError('Cursor missing or invalid "id"');
  }

  // Verify created_at is a parseable date (doesn't need to be a real row)
  if (isNaN(Date.parse(created_at))) {
    throw new CursorError('Cursor "created_at" is not a valid ISO timestamp');
  }

  // Verify id is a valid UUID v4 format (Supabase default PK type).
  if (!UUID_RE.test(id)) {
    throw new CursorError('Cursor "id" is not a valid UUID');
  }

  return { created_at, id };
}

// ─── Custom error class ───────────────────────────────────────────────────

export class CursorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CursorError';
    this.statusCode = 400;
  }
}
