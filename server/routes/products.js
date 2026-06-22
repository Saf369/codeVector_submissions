/**
 * GET /products — Keyset (cursor) paginated product listing via Supabase.
 *
 * ── HOW THE CURSOR QUERY WORKS WITH SUPABASE ─────────────────────────────
 *
 * Supabase JS client uses PostgREST under the hood. PostgREST supports
 * complex filters via `.or()`, which we use to express the keyset condition:
 *
 *   (created_at, id) < (:cursor_ca, :cursor_id)
 *
 * Expanded into PostgREST filter syntax:
 *   .or(`created_at.lt.${ca},and(created_at.eq.${ca},id.lt.${id})`)
 *
 * This tells PostgREST: "rows where created_at is strictly less than the
 * cursor timestamp, OR rows with the same timestamp but a smaller id."
 * This is mathematically identical to the SQL row-value comparison.
 *
 * ── EDGE CASES (same as the SQLite version) ──────────────────────────────
 *
 * 1. Deleted anchor row     → cursor marks a position, not a row — still works
 * 2. Concurrent inserts     → land before cursor in DESC order — invisible
 * 3. Concurrent updates     → don't touch created_at/id — position unchanged
 * 4. Same-microsecond rows  → UUID tiebreaker guarantees deterministic order
 * 5. Empty result           → { items: [], nextCursor: null, count: 0 }
 * 6. Last page              → over-fetch-by-1 detects end without extra query
 */

import { Router } from 'express';
import { z } from 'zod';
import { supabase } from '../supabase.js';
import { decodeCursor, encodeCursor, CursorError } from '../lib/cursor.js';

const router = Router();

const ProductsQuerySchema = z.object({
  category: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().min(1).max(100).default(20),
});

router.get('/products', async (req, res) => {
  try {
    // ── Validate Query Parameters ──────────────────────────────────────────
    const parsedQuery = ProductsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Invalid query parameters', details: parsedQuery.error.format() });
    }
    
    const { category, cursor, limit } = parsedQuery.data;

    // ── Decode cursor if provided ────────────────────────────────────────
    let cursorValues = null;
    if (cursor) {
      cursorValues = decodeCursor(cursor);
    }

    // ── Build the Supabase query ─────────────────────────────────────────
    //
    // We build the query step-by-step. Supabase's JS client is chainable,
    // and each method returns a new query builder (immutable-style).

    let query = supabase
      .from('products')
      .select('id, name, category, price, created_at, updated_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    // Category filter (optional)
    if (category && category !== 'All') {
      query = query.eq('category', category);
    }

    // Cursor condition — the keyset "seek".
    //
    // This is the Supabase/PostgREST equivalent of:
    //   WHERE (created_at, id) < (:cursor_ca, :cursor_id)
    //
    // Expanded as: created_at < ca  OR  (created_at = ca AND id < id)
    //
    // The `.or()` filter passes through to PostgREST, which converts it
    // to a parameterized WHERE clause — no SQL injection risk.
    if (cursorValues) {
      query = query.or(
        `created_at.lt.${cursorValues.created_at},` +
        `and(created_at.eq.${cursorValues.created_at},id.lt.${cursorValues.id})`
      );
    }

    // Over-fetch by 1 to detect if there's a next page without a second query.
    query = query.limit(limit + 1);

    // ── Execute ──────────────────────────────────────────────────────────
    const { data: rows, count, error } = await query;

    if (error) {
      console.error('[products] Supabase error:', error);
      return res.status(500).json({ error: error.message });
    }

    // ── Determine next cursor ────────────────────────────────────────────
    let hasNextPage = false;
    if (rows.length > limit) {
      hasNextPage = true;
      rows.pop(); // remove the extra "peek" row
    }

    let nextCursor = null;
    if (hasNextPage && rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      nextCursor = encodeCursor(lastRow.created_at, lastRow.id);
    }

    res.json({
      items: rows,
      nextCursor,
      count: null, // Exact counts removed for scalability
    });
  } catch (err) {
    if (err instanceof CursorError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('[products] Unexpected error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
