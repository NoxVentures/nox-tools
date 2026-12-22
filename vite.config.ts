import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'

export default defineConfig({
  base: '/',
  plugins: [react()],
  worker: { format: 'es' },
  // The Move compiler finds its WASM next to its own file; pre-bundling (dev server) would move it away.
  optimizeDeps: { exclude: ['@zktx.io/sui-move-builder'] },
})
