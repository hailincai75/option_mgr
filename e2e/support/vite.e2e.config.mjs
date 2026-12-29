import path from 'node:path'
import { fileURLToPath } from 'node:url'
import base from '../../frontend/vite.config.ts'

/**
 * The app's own Vite config with a separate dependency cache per E2E dev server (E2E_VITE_CACHE_DIR, set by backend.ts).
 * With the default cache (frontend/node_modules/.vite) the workers' servers and the developer's own server on 5173
 * rewrite each other's optimized dependencies: pages then load two copies of React ("Invalid hook call", blank page).
 */
const cacheDir = process.env.E2E_VITE_CACHE_DIR
if (!cacheDir) throw new Error('E2E_VITE_CACHE_DIR is not set')
const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend')

export default {
  ...base,
  cacheDir,
  server: { ...base.server, fs: { allow: [frontendDir, cacheDir] } },
}
