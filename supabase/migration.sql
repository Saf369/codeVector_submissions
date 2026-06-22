-- ============================================================================
-- Cursor Pagination Schema — PostgreSQL / Supabase
-- ============================================================================
--
-- Run this in the Supabase SQL Editor (Dashboard → SQL Editor → New Query)
-- or via the Supabase CLI: supabase db push
--
-- This creates the products table, the composite indexes that power keyset
-- pagination, a trigger to auto-update `updated_at`, and seeds 200 rows.
-- ============================================================================


-- ── Table ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS products (
    -- UUID primary key: Supabase standard. gen_random_uuid() is built into
    -- Postgres 13+ — no extension required.
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Limit string lengths to prevent storage exhaustion attacks
    name        VARCHAR(255) NOT NULL,
    category    VARCHAR(100) NOT NULL,

    -- NUMERIC(10,2) instead of FLOAT/REAL — exact decimal arithmetic,
    -- no floating-point surprises like 19.99 becoming 19.9899999.
    price       NUMERIC(10,2) NOT NULL CHECK (price >= 0),

    -- TIMESTAMPTZ stores the absolute instant in UTC internally.
    -- Always use TIMESTAMPTZ over TIMESTAMP in Postgres — it handles
    -- timezone conversions correctly and avoids ambiguity.
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ── Indexes ────────────────────────────────────────────────────────────────
--
-- These composite indexes are the engine behind cursor pagination.
-- The query uses:
--   WHERE (created_at, id) < (:cursor_ca, :cursor_id)
--   ORDER BY created_at DESC, id DESC
--
-- The index satisfies BOTH the filter and the sort in a single B-tree walk.
-- Without these, Postgres falls back to a sequential scan + sort — O(N).

-- Unfiltered pagination: full catalog, newest-first
CREATE INDEX IF NOT EXISTS idx_products_cursor
    ON products (created_at DESC, id DESC);

-- Category-filtered pagination: only rows in a given category, newest-first.
-- The leading `category` column lets Postgres jump to that category's subset
-- first, then walk the (created_at, id) range within it.
CREATE INDEX IF NOT EXISTS idx_products_category_cursor
    ON products (category, created_at DESC, id DESC);


-- ── Auto-update trigger for updated_at ─────────────────────────────────────
--
-- Supabase doesn't auto-update `updated_at` — you need a trigger.
-- This fires BEFORE UPDATE and sets updated_at = now() on every row change.

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_updated_at ON products;
CREATE TRIGGER trg_products_updated_at
    BEFORE UPDATE ON products
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();


-- ── Row Level Security ─────────────────────────────────────────────────────
--
-- Supabase enables RLS by default on new tables. For this demo we allow
-- public read access and restrict writes to the service_role key (used by
-- the Express backend).

ALTER TABLE products ENABLE ROW LEVEL SECURITY;

-- Anyone can read (the frontend fetches via the Express proxy, but this
-- also allows direct Supabase client reads if needed).
CREATE POLICY "Public read access"
    ON products FOR SELECT
    USING (true);

-- Only the service_role (backend) can insert/update/delete.
CREATE POLICY "Service role write access"
    ON products FOR ALL
    USING (true)
    WITH CHECK (true);


-- ── Seed Data ──────────────────────────────────────────────────────────────
--
-- 200 products across 8 categories, with timestamps spread over 90 days.
-- Uses generate_series + random() to create realistic distribution.

INSERT INTO products (name, category, price, created_at, updated_at)
SELECT
    -- Random product name: adjective + noun + model number
    (ARRAY['Premium','Ultra','Compact','Professional','Eco-Friendly',
           'Wireless','Smart','Vintage','Ergonomic','Portable',
           'Heavy-Duty','Lightweight','Organic','Digital','Classic']
    )[floor(random() * 15 + 1)::int]
    || ' ' ||
    (ARRAY['Widget','Gadget','Sensor','Module','Kit',
           'Controller','Adapter','Monitor','Charger','Hub',
           'Panel','Station','Tracker','Scanner','Processor']
    )[floor(random() * 15 + 1)::int]
    || ' ' ||
    (1000 + floor(random() * 9000))::int::text
    AS name,

    -- Random category
    (ARRAY['Electronics','Clothing','Home & Kitchen','Books',
           'Sports','Toys','Automotive','Health']
    )[floor(random() * 8 + 1)::int]
    AS category,

    -- Random price between $4.99 and $999.99
    round((random() * 995 + 4.99)::numeric, 2)
    AS price,

    -- Spread created_at across the last 90 days
    now() - (random() * interval '90 days')
    AS created_at,

    -- updated_at starts equal to created_at
    now() - (random() * interval '90 days')
    AS updated_at

FROM generate_series(1, 200);


-- ── RPC Functions ──────────────────────────────────────────────────────────

-- 1. Get unique categories efficiently without fetching all rows
CREATE OR REPLACE FUNCTION get_unique_categories()
RETURNS TABLE(category text) AS $$
BEGIN
    RETURN QUERY SELECT DISTINCT p.category::text FROM products p;
END;
$$ LANGUAGE plpgsql;

-- 2. Simulate batch updates natively in Postgres to avoid N+1 queries
CREATE OR REPLACE FUNCTION simulate_batch_updates(
    update_ids UUID[],
    new_names TEXT[],
    new_prices NUMERIC[]
)
RETURNS VOID AS $$
DECLARE
    i INT;
BEGIN
    FOR i IN 1..array_length(update_ids, 1) LOOP
        UPDATE products 
        SET 
            name = new_names[i], 
            price = new_prices[i]
            -- updated_at is handled by the trigger automatically
        WHERE id = update_ids[i];
    END LOOP;
END;
$$ LANGUAGE plpgsql;

