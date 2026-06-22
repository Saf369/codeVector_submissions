import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      // Forward API requests to Express backend on port 3001
      '/products': 'http://localhost:3001',
      '/categories': 'http://localhost:3001',
      '/dev': 'http://localhost:3001',
    },
  },
})
