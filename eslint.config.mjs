/**
 * ESLint flat configuration for NorthBarn Studio.
 *
 * Enforces `no-empty` with `allowEmptyCatch: false` across all TypeScript,
 * TSX, and JavaScript sources (including `src/`, `scripts/`, and `server.ts`).
 * Mechanically verified in `npm run lint` and CI via `scripts/checkNoEmptyCatch.ts`
 * with zero extra npm dependencies.
 */
export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'data/**', 'public/**'],
  },
  {
    files: ['server.ts', 'src/**/*.{ts,tsx,js,jsx,mjs,cjs}', 'scripts/**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
];
