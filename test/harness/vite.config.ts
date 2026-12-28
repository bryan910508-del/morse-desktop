import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Every component of the renderer under its name, also those no file gives away: boxes.ts shows one by itself.
const parts = (): Plugin => ({ name: 'morse-parts', enforce: 'pre', transform(code, id) {
  if (!/\/src\/renderer\/src\/.*\.tsx$/.test(id.split('?')[0]!) || id.includes('?raw')) return null
  const names = [...code.matchAll(/^(?:export )?(?:default )?(?:function ([A-Z]\w*)|const ([A-Z]\w*) = (?:memo|forwardRef|lazy|\([^)]*\)[^=]*=>|function))/gm)].map(found => found[1] ?? found[2])
  return names.length ? { code: `${code}\n;Object.assign((globalThis.__parts ??= {}), { ${names.join(', ')} })\n`, map: null } : null
} })

// `npx vite --config test/harness/vite.config.ts` serves the renderer with the fake bridge.
export default defineConfig({
  root: resolve(__dirname),
  publicDir: resolve(__dirname, '../../resources/brand'),
  plugins: [parts(), react()],
  server: { port: 5199, strictPort: true, fs: { allow: [resolve(__dirname, '../..')] } }
})
