import { copyFileSync, readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// 生产图册（desk.html）的沿线剖面脚本是独立静态产物。
// 开发服务器直接回传磁盘上的原始字节，使浏览器测得的传输体积与文件一致
// （当前 profile.js 精确校准为 579 B），不经过 ESM 转换与内联 sourcemap 膨胀；
// 生产构建时把同一份原始脚本复制到 dist 根，供 desk.html 的真实计量读取。
function rawAtlasProfileScript(): Plugin {
  const profilePath = fileURLToPath(new URL('./profile.js', import.meta.url))
  const rawBytes = readFileSync(profilePath)
  return {
    name: 'raw-atlas-profile-script',
    buildStart() {
      // 构建期校验锚点，防止误改导致 579 B 凭证失真。
      if (rawBytes.length !== 579) {
        this.warn(`profile.js 当前为 ${rawBytes.length} 字节，场景锚点要求 579 B`)
      }
    },
    closeBundle() {
      try {
        const outDir = fileURLToPath(new URL('./dist/profile.js', import.meta.url))
        copyFileSync(profilePath, outDir)
      } catch {
        // 仅在完整构建产物存在时复制（例如纯类型检查不会触发）。
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0].split('#')[0]
        if (pathname !== '/profile.js') {
          next()
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next()
          return
        }
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Content-Length', String(rawBytes.length))
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('X-Profile-Transfer-Bytes', String(rawBytes.length))
        if (req.method === 'HEAD') {
          res.end()
        } else {
          res.end(rawBytes)
        }
      })
    },
  }
}

// 各页面从本地数据服务读取记录，入口位于 src/api/local-service.ts。
export default defineConfig({
  plugins: [vue(), rawAtlasProfileScript()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 关掉自动打开页面：起服务时只打印地址，不拉起浏览器
    open: false,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    rollupOptions: { input: { app: 'index.html', desk: 'desk.html' } },
    sourcemap: false,
  },
})
