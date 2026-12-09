import { defineConfig } from 'vite'

export default defineConfig({
  base: './', // 兼容 GitHub Pages 项目站点路径
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
})
