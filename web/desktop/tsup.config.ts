import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    main: 'src/main.ts',
    preload: 'src/preload.ts',
  },
  format: ['cjs'],
  outDir: 'dist',
  outExtension: () => ({ js: '.cjs' }),
  platform: 'node',
  target: 'node22',
  external: ['electron'],
  noExternal: [/^@(bitchord|morbit)\//],
  splitting: false,
  clean: true,
  sourcemap: false,
  minify: false,
});
