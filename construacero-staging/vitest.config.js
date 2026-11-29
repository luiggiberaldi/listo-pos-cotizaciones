export default {
  // OP-2026-113: JSX moderno para las pruebas que dibujan componentes (sin importar React a mano).
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: [
      'src/utils/__tests__/**/*.test.js',
      'api/lib/__tests__/**/*.test.js',
      'api/handlers/__tests__/**/*.test.js',
      'src/components/despachos/__tests__/**/*.test.js',
      'src/components/auth/__tests__/**/*.test.js',
      'src/services/__tests__/**/*.test.js',
      'src/components/clientes/__tests__/**/*.test.jsx',
    ],
    exclude: [
      '**/node_modules/**',
      '**/.wrangler/**',
      '**/dist/**',
      '**/coverage/**',
      '**/docs/**',
    ],
  },
}
