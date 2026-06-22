import { useState, useEffect, useCallback, useRef } from 'react';

/**
 * Cursor-pagination demo component.
 *
 * This single file drives the entire UI. It intentionally avoids external state
 * libraries, routers, or component kits — the goal is to demonstrate the
 * database pagination strategy itself, not frontend architecture.
 *
 * Key idea: every "Load more" request sends the opaque `nextCursor` value
 * returned by the previous response, not a page number. The backend resolves
 * that cursor to a WHERE clause (e.g. `WHERE (created_at, id) > (?, ?)`)
 * instead of an OFFSET, so concurrent inserts/deletes can never cause rows to
 * be duplicated or skipped across pages.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const API_BASE = '';           // same-origin; change if backend is elsewhere
const PAGE_SIZE = 20;
const SIMULATE_NEW = 25;
const SIMULATE_UPDATE = 25;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Thin fetch wrapper that rejects on non-2xx and returns parsed JSON.
 * Keeps the component code focused on state, not HTTP boilerplate.
 */
async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}${body ? `: ${body}` : ''}`);
  }
  return res.json();
}

/**
 * Build the query string for GET /products.
 *
 * WHY a cursor and not OFFSET:
 *   OFFSET N tells the DB "skip the first N rows", which means the DB still
 *   has to *scan* those N rows — O(N) per page, getting slower the deeper you
 *   go. With cursor pagination the backend uses a keyset condition like
 *   WHERE (created_at, id) > (:last_created_at, :last_id), which the index
 *   satisfies in O(1) regardless of how many pages you've already fetched.
 *
 *   More critically, if rows are inserted or deleted between two page fetches,
 *   OFFSET-based pagination will either show a row twice or skip one entirely
 *   because the "skip N" window shifts. Cursor-based pagination is immune to
 *   this: the cursor encodes the exact position of the last row the client
 *   saw, so the next page starts right after it no matter what changed around it.
 */
function buildProductsURL(category, cursor) {
  const params = new URLSearchParams();

  // Only send category when filtering — "All" means no filter on the backend.
  if (category && category !== 'All') {
    params.set('category', category);
  }
  params.set('limit', String(PAGE_SIZE));

  // Cursor is the opaque continuation token from the previous response's
  // `nextCursor`. On the first request it's null, so we omit it entirely and
  // the backend starts from the beginning of the result set.
  if (cursor) {
    params.set('cursor', cursor);
  }

  return `/products?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function App() {
  // ---- Category filter state ----
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [catError, setCatError] = useState(null);

  // ---- Product list + pagination state ----
  const [products, setProducts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [pageCursors, setPageCursors] = useState([null]);
  const [currentPage, setCurrentPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [initialLoad, setInitialLoad] = useState(true);

  // ---- Simulation state ----
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState(null);

  // Guard against state updates on unmounted component / stale closures.
  // Using a ref so the latest category is always available inside callbacks
  // without needing it in dependency arrays that would cause re-fetches.
  const activeCategoryRef = useRef(selectedCategory);
  activeCategoryRef.current = selectedCategory;

  // -----------------------------------------------------------------------
  // Fetch categories once on mount
  // -----------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    apiFetch('/categories')
      .then((data) => {
        if (!cancelled) setCategories(data.categories ?? []);
      })
      .catch((err) => {
        if (!cancelled) setCatError(err.message);
      });
    return () => { cancelled = true; };
  }, []);

  // -----------------------------------------------------------------------
  // Fetch products — first page or next page
  // -----------------------------------------------------------------------

  /**
   * @param {string|null} cursor  – null for "start from the top"
   */
  const fetchProducts = useCallback(async (cursor = null) => {
    setLoading(true);
    setError(null);

    try {
      const url = buildProductsURL(activeCategoryRef.current, cursor);
      const data = await apiFetch(url);

      const items = Array.isArray(data.items) ? data.items : [];
      setProducts(items);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setInitialLoad(false);
    }
  }, []);

  // -----------------------------------------------------------------------
  // Refetch from scratch when category changes
  // -----------------------------------------------------------------------
  useEffect(() => {
    // Reset all pagination state — a new category means a completely new
    // result set, so the old cursor is meaningless.
    setProducts([]);
    setNextCursor(null);
    setPageCursors([null]);
    setCurrentPage(0);
    setError(null);
    setInitialLoad(true);
    fetchProducts(null);
  }, [selectedCategory, fetchProducts]);

  // -----------------------------------------------------------------------
  // Simulate concurrent writes (demo-only endpoint)
  // -----------------------------------------------------------------------
  const handleSimulate = async () => {
    setSimLoading(true);
    setSimResult(null);
    try {
      await apiFetch('/dev/simulate-changes', {
        method: 'POST',
        headers: {
          'x-api-key': 'dev_simulate_secret',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          newCount: SIMULATE_NEW,
          updateCount: SIMULATE_UPDATE,
        }),
      });
      setSimResult(`${SIMULATE_NEW} inserted, ${SIMULATE_UPDATE} updated`);
    } catch (err) {
      setSimResult(`Simulation failed: ${err.message}`);
    } finally {
      setSimLoading(false);
    }
  };

  // -----------------------------------------------------------------------
  // Retry handler for error states
  // -----------------------------------------------------------------------
  const handleRetry = () => {
    fetchProducts(pageCursors[currentPage]);
  };

  // -----------------------------------------------------------------------
  // Pagination handlers
  // -----------------------------------------------------------------------
  const handleNextPage = () => {
    if (!nextCursor) return;
    const nextPage = currentPage + 1;
    if (nextPage >= pageCursors.length) {
      setPageCursors((prev) => [...prev, nextCursor]);
    }
    setCurrentPage(nextPage);
    fetchProducts(nextCursor);
  };

  const handlePrevPage = () => {
    if (currentPage > 0) {
      const prevPage = currentPage - 1;
      setCurrentPage(prevPage);
      fetchProducts(pageCursors[prevPage]);
    }
  };

  // -----------------------------------------------------------------------
  // Render
  // -----------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-white text-gray-900 p-6 md:p-10 max-w-6xl mx-auto">

      {/* ── Header ──────────────────────────────────────────────────── */}
      <h1 className="text-xl font-bold tracking-tight mb-1">
        Cursor Pagination — Product Catalog
      </h1>
      <p className="text-xs text-gray-400 mb-6 font-mono">
        GET /products · cursor-keyset · Vite + React demo
      </p>

      {/* ── Explainer (requirement #6) ──────────────────────────────── */}
      <div className="border border-gray-200 rounded p-4 mb-6 text-sm leading-relaxed text-gray-700 bg-gray-50">
        <p>
          <span className="font-semibold">Why cursor pagination instead of OFFSET?</span>{' '}
          Traditional <code className="text-xs bg-gray-200 px-1 rounded">OFFSET/LIMIT</code> pagination
          tells the database &ldquo;skip N rows, then return the next M.&rdquo; This has two problems:
          (1)&nbsp;if rows are inserted or deleted between page fetches, the window shifts and the client
          either sees duplicate rows or misses some entirely; (2)&nbsp;the database must scan through all
          N skipped rows to find the starting point — an O(N) cost that grows linearly with page depth.
        </p>
        <p className="mt-2">
          Cursor-based pagination instead encodes the position of the last row the client received
          (typically a composite key like <code className="text-xs bg-gray-200 px-1 rounded">(created_at, id)</code>).
          The backend turns this into a <code className="text-xs bg-gray-200 px-1 rounded">WHERE</code> clause
          that the index satisfies in O(1), regardless of how deep into the dataset we are. Concurrent writes
          don&rsquo;t affect the window because the cursor marks a fixed point, not an offset count.
          Use the &ldquo;Simulate concurrent changes&rdquo; button below, then continue loading pages to
          see this stability in action.
        </p>
      </div>

      {/* ── Controls row ────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">

        {/* Category filter */}
        <div className="flex items-center gap-2">
          <label htmlFor="cat-select" className="text-sm font-medium text-gray-600">
            Category:
          </label>
          <select
            id="cat-select"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="border border-gray-300 rounded px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
          >
            <option value="All">All</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          {catError && (
            <span className="text-xs text-red-500">Failed to load categories</span>
          )}
        </div>

        {/* Spacer */}
        <div className="flex-1" />

        {/* Simulate button */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSimulate}
            disabled={simLoading}
            className="text-sm px-3 py-1.5 border border-amber-300 bg-amber-50 text-amber-800 rounded hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {simLoading ? 'Simulating…' : 'Simulate concurrent changes'}
          </button>
          {simResult && (
            <span className="text-xs font-mono text-gray-600">{simResult}</span>
          )}
        </div>
      </div>

  

      {/* Row count (Removed Exact Count for Scalability) */}
      <div className="text-xs text-gray-400 mb-3">
        <span>
          Showing {products.length} products
          {selectedCategory !== 'All' ? ` in "${selectedCategory}"` : ''}
        </span>
      </div>

      {/* ── Error state ─────────────────────────────────────────────── */}
      {error && (
        <div className="border border-red-200 bg-red-50 text-red-700 text-sm rounded p-3 mb-4 flex items-center justify-between">
          <span>Fetch failed: {error}</span>
          <button
            onClick={handleRetry}
            className="text-red-700 underline hover:text-red-900 text-sm font-medium ml-4"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Table ───────────────────────────────────────────────────── */}
      <div className="border border-gray-200 rounded overflow-x-auto mb-4">
        <table className="w-full text-sm text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase text-xs tracking-wide">
              <th className="px-4 py-2.5 font-semibold">id</th>
              <th className="px-4 py-2.5 font-semibold">name</th>
              <th className="px-4 py-2.5 font-semibold">category</th>
              <th className="px-4 py-2.5 font-semibold text-right">price</th>
              <th className="px-4 py-2.5 font-semibold">created_at</th>
              <th className="px-4 py-2.5 font-semibold">updated_at</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {/* Loading placeholder on initial load */}
            {initialLoad && loading && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                  Loading…
                </td>
              </tr>
            )}

            {/* Empty state */}
            {!loading && !initialLoad && products.length === 0 && !error && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                  No products found{selectedCategory !== 'All' ? ` in "${selectedCategory}"` : ''}.
                </td>
              </tr>
            )}

            {/* Data rows */}
            {products.map((p) => (
              <tr key={p.id} className="hover:bg-gray-50">
                <td className="px-4 py-2 font-mono text-xs text-gray-400 whitespace-nowrap">
                  {p.id}
                </td>
                <td className="px-4 py-2 font-medium text-gray-800 whitespace-nowrap">
                  {p.name}
                </td>
                <td className="px-4 py-2 text-gray-600 whitespace-nowrap">
                  {p.category}
                </td>
                <td className="px-4 py-2 text-gray-800 text-right tabular-nums whitespace-nowrap">
                  ${typeof p.price === 'number' ? p.price.toFixed(2) : p.price}
                </td>
                <td className="px-4 py-2 text-gray-500 text-xs whitespace-nowrap font-mono">
                  {p.created_at}
                </td>
                <td className="px-4 py-2 text-gray-500 text-xs whitespace-nowrap font-mono">
                  {p.updated_at}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ───────────────────────────────────────────────── */}
      <div className="flex justify-between items-center mt-4 mb-10">
        <button
          onClick={handlePrevPage}
          disabled={loading || currentPage === 0}
          className="text-sm px-5 py-2 rounded border font-medium
            border-gray-300 text-gray-700 bg-white hover:bg-gray-50
            disabled:text-gray-300 disabled:bg-gray-50 disabled:border-gray-200 disabled:cursor-not-allowed"
        >
          Previous
        </button>
        <span className="text-sm text-gray-500 font-medium">
          Page {currentPage + 1}
        </span>
        <button
          onClick={handleNextPage}
          disabled={loading || !nextCursor}
          className="text-sm px-5 py-2 rounded border font-medium
            border-gray-300 text-gray-700 bg-white hover:bg-gray-50
            disabled:text-gray-300 disabled:bg-gray-50 disabled:border-gray-200 disabled:cursor-not-allowed"
        >
          Next
        </button>
      </div>
    </div>
  );
}
