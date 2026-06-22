/**
 * POST /dev/simulate-changes — via Supabase.
 *
 * Inserts `newCount` fresh products and updates `updateCount` random
 * existing ones. Demonstrates cursor pagination's immunity to
 * concurrent writes.
 *
 * NOTE: Supabase's JS client doesn't support multi-statement
 * transactions natively. Each .insert() / .update() is a separate
 * HTTP request to PostgREST. For true atomicity in production, use
 * a Postgres function via supabase.rpc(). For this demo, eventual
 * consistency is acceptable — partial success still demonstrates
 * the pagination behavior.
 */

import { Router } from 'express';
import { supabase, CATEGORIES } from '../supabase.js';
import crypto from 'crypto';

const router = Router();

const ADJECTIVES = [
  'New', 'Fresh', 'Updated', 'Simulated', 'Generated',
  'Hot', 'Recent', 'Latest', 'Modern', 'Advanced',
];
const NOUNS = [
  'Item', 'Product', 'Gizmo', 'Device', 'Tool',
  'Unit', 'Component', 'Part', 'Accessory', 'Supply',
];

function randomName() {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${a} ${n} ${Math.floor(Math.random() * 9000) + 1000}`;
}

function randomPrice() {
  return Math.round((Math.random() * 995 + 4.99) * 100) / 100;
}

router.post('/dev/simulate-changes', async (req, res) => {
  // Simple API key check to prevent abuse
  const apiKey = req.headers['x-api-key'];
  if (apiKey !== process.env.SIMULATE_API_KEY) {
    return res.status(401).json({ error: 'Unauthorized. Invalid API key.' });
  }

  try {
    const { newCount = 10, updateCount = 10 } = req.body || {};

    // Clamp inputs to prevent abuse
    const nc = Math.min(Math.max(0, Number(newCount) || 0), 500);
    const uc = Math.min(Math.max(0, Number(updateCount) || 0), 500);

    let inserted = 0;
    let updated = 0;

    // ── Inserts ──────────────────────────────────────────────────────────
    // New rows get `created_at = now()` (Postgres default), so they land
    // BEFORE the cursor in DESC sort order — invisible to ongoing pagination.
    if (nc > 0) {
      const rows = Array.from({ length: nc }, () => ({
        // Let Postgres generate the UUID via gen_random_uuid() default
        name: randomName(),
        category: CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)],
        price: randomPrice(),
        // created_at and updated_at use the DEFAULT now() — no need to set
      }));

      const { error: insertError, data } = await supabase
        .from('products')
        .insert(rows)
        .select('id');

      if (insertError) {
        console.error('[simulate] Insert error:', insertError);
        return res.status(500).json({ error: `Insert failed: ${insertError.message}` });
      }
      inserted = data?.length ?? nc;
    }

    // ── Updates ──────────────────────────────────────────────────────────
    // We update `name`, `price` — but NOT `created_at` or `id`.
    // The `updated_at` column is handled by the Postgres trigger.
    // Since the cursor is keyed on (created_at, id), updates to other
    // columns cannot move a row's position in the pagination order.
    if (uc > 0) {
      // Fetch random row IDs to update
      const { data: allIds, error: fetchError } = await supabase
        .from('products')
        .select('id')
        .limit(1000);

      if (fetchError) {
        console.error('[simulate] Fetch IDs error:', fetchError);
        return res.status(500).json({ error: `Fetch failed: ${fetchError.message}` });
      }

      // Shuffle and take `uc` IDs
      const shuffled = allIds.sort(() => Math.random() - 0.5).slice(0, uc);
      
      const updateIds = shuffled.map(s => s.id);
      const newNames = updateIds.map(() => randomName());
      const newPrices = updateIds.map(() => randomPrice());

      // Update in a single batch using the RPC function
      const { error: updateError } = await supabase.rpc('simulate_batch_updates', {
        update_ids: updateIds,
        new_names: newNames,
        new_prices: newPrices
      });

      if (updateError) {
        console.error('[simulate] Batch update error:', updateError);
      } else {
        updated = updateIds.length;
      }
    }

    res.json({ inserted, updated });
  } catch (err) {
    console.error('[simulate] Unexpected error:', err);
    res.status(500).json({ error: 'Simulation failed' });
  }
});

export default router;
