import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@testing-library/react': path.resolve(
        './node_modules/@testing-library/react',
      ),
      'react-router-dom': path.resolve('./node_modules/react-router-dom'),
      'react/jsx-dev-runtime': path.resolve(
        './node_modules/react/jsx-dev-runtime.js',
      ),
      'react/jsx-runtime': path.resolve('./node_modules/react/jsx-runtime.js'),
    },
  },
  server: {
    fs: {
      allow: [path.resolve('.'), path.resolve('..')],
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    include: [
      'src/**/*.test.{ts,tsx}',
      '../tests/frontend/unit/**/*.test.{ts,tsx}',
    ],
  },
});
