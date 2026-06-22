
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import ws from 'ws';

globalThis.WebSocket = ws;

dotenv.config();
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error(
    '[supabase] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env\n' +
    '  1. Copy .env.example to .env\n' +
    '  2. Fill in your Supabase project credentials\n' +
    '  3. Restart the server'
  );
  process.exit(1);
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {

    autoRefreshToken: false,
    persistSession: false,
  },
});

/**
 * Hardcoded category list — matches what the seed data uses.
 * Used by the simulate endpoint to pick random categories for new rows.
 */
export const CATEGORIES = [
  'Electronics',
  'Clothing',
  'Home & Kitchen',
  'Books',
  'Sports',
  'Toys',
  'Automotive',
  'Health',
];
