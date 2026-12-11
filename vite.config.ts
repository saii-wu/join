import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the same build works at /join/ on GitHub Pages,
  // at saii.at/join later, or at a root domain.
  base: './',
  build: {
    target: ['es2020', 'safari15'],
    assetsInlineLimit: 0,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
