import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@basyta/design-tokens': path.resolve(__dirname, '../../packages/design-tokens/src/index.ts'),
      '@basyta/localization': path.resolve(__dirname, '../../packages/localization/src/index.ts'),
      '@basyta/shared-types': path.resolve(__dirname, '../../packages/shared-types/src/index.ts'),
    },
  },
  server: {
    port: 5180,
    strictPort: true,
  },
});
