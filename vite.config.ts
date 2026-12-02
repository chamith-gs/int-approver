import { defineConfig } from 'vite'
import { resolve } from 'node:path'

// Relative base: works on GitHub Pages (/int-approver/) and anywhere else.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        orders: resolve(__dirname, 'orders.html'),
        order: resolve(__dirname, 'order.html'),
        regulatory: resolve(__dirname, 'regulatory.html'),
        exports: resolve(__dirname, 'exports.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
      },
    },
  },
})
