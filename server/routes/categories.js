/**
 * GET /categories — Returns distinct category values from Supabase.
 *
 * Uses a raw Postgres query via supabase.rpc() or a SELECT DISTINCT.
 * The Supabase JS client doesn't have a native `.distinct()` method
 * for a single column, so we use a minimal RPC function or a workaround.
 *
 * Workaround: select all categories and deduplicate in JS. For ~200 rows
 * this is fine. For production scale, create a Postgres function or a
 * materialized view.
 */

import { Router } from 'express';
import { supabase } from '../supabase.js';

const router = Router();

router.get('/categories', async (_req, res) => {
  try {
    // Uses the get_unique_categories RPC function defined in migration.sql
    // This executes DISTINCT inside Postgres, returning only the unique categories
    // and preventing the Express server from crashing with OOM errors at scale.
    const { data, error } = await supabase.rpc('get_unique_categories');

    if (error) {
      console.error('[categories] Supabase error:', error);
      return res.status(500).json({ error: error.message });
    }

    // Sort the results (already deduplicated by PG)
    const unique = data.map((r) => r.category).sort();

    res.json({ categories: unique });
  } catch (err) {
    console.error('[categories] Unexpected error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
