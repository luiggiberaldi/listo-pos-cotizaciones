export default {
  // Mismo global de compilación que vite.config.js (queryPersister lo usa como
  // cache-buster); con un valor fijo basta para los tests.
  define: {
    __APP_VERSION__: JSON.stringify('test'),
  },
  // OP-2026-113: JSX moderno para las pruebas que dibujan componentes (sin importar React a mano).
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: [
      'src/utils/__tests__/**/*.test.js',
      'api/lib/__tests__/**/*.test.js',
      'api/handlers/__tests__/**/*.test.js',
      'scripts/lib/__tests__/codMainRelease.test.js',
      'scripts/lib/__tests__/invariantes.test.js',
      'src/components/despachos/__tests__/ConciliarCodModal.test.js',
      'src/components/despachos/__tests__/CodigosExternosEditor.test.js',
      'src/components/despachos/__tests__/EditarPagoEntregadoModal.test.js',
      'src/components/despachos/__tests__/EditarItemsDespachoModal.test.js',
      'src/components/inventario/__tests__/ProductoFormMetadatos.test.js',
      'src/utils/__tests__/egresoInventarioContract.test.js',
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
