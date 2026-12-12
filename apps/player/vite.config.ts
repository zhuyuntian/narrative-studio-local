import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // 相对路径，确保可直接部署到任意子目录、itch.io、静态托管或 Tauri 桌面壳
  base: './',
  publicDir: false,
  build: {
    target: ['es2018', 'chrome80', 'safari13', 'ios13'],
    outDir: 'dist',
    emptyOutDir: true,
  },
  plugins: [react()],
});
