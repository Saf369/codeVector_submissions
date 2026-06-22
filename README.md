# Code Vector Submission

**Note:** This is a demo project created for the Code Vector submission. It is primarily a backend-oriented project designed to demonstrate a robust, production-ready cursor-based pagination system using Node.js, Express, and Supabase (PostgreSQL).

## Overview

This project showcases how to implement secure, keyset-driven cursor pagination. Instead of using traditional `OFFSET/LIMIT` pagination (which suffers from performance degradation on deep pages and data anomalies during concurrent writes), this project uses a cryptographically signed cursor to ensure exact, O(1) performance regardless of how deep you paginate.

### Key Features
- **Backend-Oriented Architecture**: A custom Express.js server that securely interfaces with Supabase.
- **Cursor Keyset Pagination**: Uses `(created_at, id)` composite indexes for high-performance database querying.
- **Secure Cursors**: Pagination tokens are HMAC-signed to prevent tampering and ensure security.
- **Simulated Concurrent Writes**: Built-in endpoints to simulate high-throughput environments and prove the stability of cursor pagination over offset pagination.
- **Frontend Demo**: A minimal React + Vite frontend to visualize the cursor pagination in action.

## Tech Stack
- **Backend**: Node.js, Express, `@supabase/supabase-js`
- **Database**: PostgreSQL (via Supabase)
- **Frontend**: React, Vite, TailwindCSS

## Setup & Running Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Environment Variables:**
   Copy `.env.example` to `.env` and fill in your Supabase credentials:
   ```bash
   SUPABASE_URL=your_supabase_url
   SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
   PORT=3001
   CURSOR_SECRET=a_secure_random_string
   ```

3. **Database Migration:**
   Run the SQL provided in `supabase/migration.sql` in your Supabase SQL Editor. This will create the `products` table, required indexes, and seed it with 200 demo rows.

4. **Start the application:**
   To run both the Express backend and the Vite frontend concurrently:
   ```bash
   npm run dev:all
   ```
   
   Alternatively, you can run them separately:
   ```bash
   # Start the backend server on port 3001
   npm run server
   
   # Start the frontend dev server
   npm run dev
   ```

## Why Cursor Pagination?
Traditional `OFFSET/LIMIT` skips a designated number of rows, forcing the database to scan through all skipped rows linearly. Additionally, if rows are inserted or deleted while a user is paginating, the offset window shifts, leading to duplicated or skipped results.

Cursor pagination solves this by providing a fixed reference point (the cursor). The database simply queries rows *after* the cursor using an indexed `WHERE` clause, making the operation instantaneous and completely immune to concurrent insertions or deletions.
