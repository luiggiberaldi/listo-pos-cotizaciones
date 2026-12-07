# Plan OP-2026-138 — Ahorro de consumo de datos (PostgREST Egress) para el plan gratis de Supabase

**Número asignado:** `OP-2026-138` · **Fecha:** 2026-12-07 · **Informe de ejecución:** [OP-2026-138_ahorro-egress-supabase.md](../operaciones/OP-2026-138_ahorro-egress-supabase.md)

## En resumen

El 7 de diciembre de 2026 el consumo diario de `PostgREST Egress` llegó a **362 MB en un solo día** (proyección ~10 GB/mes frente al tope de **5 GB/mes** del plan gratis). Este plan aplica **4 optimizaciones en pantallas sin tocar la base de datos** para bajar el consumo a ~60–90 MB/día (~2 GB/mes):

1. **Clientes en memoria (`useRealtimeSync.js` + `useClientes.js`):** ante un `UPDATE` en `clientes` (ej. un abono), parchear el saldo de ese único cliente en caché (0 bytes) en lugar de re-descargar los 1.372 clientes (`1,26 MB`) en todos los dispositivos; subir `staleTime` a 30 min; quitar el reloj de 45 s en cuarentena.
2. **Inicio sin reloj de 60 s (`useDashboardMetrics.js`):** quitar `refetchInterval: 60000` y `refetchOnWindowFocus: true`, manteniendo actualización en vivo vía Tiempo Real y `staleTime: 2 min`.
3. **Inventario sin recarga al cambiar de ventana (`useInventario.js`):** cambiar `refetchOnWindowFocus` a `false` y `staleTime` a 2 min.
4. **Pruebas anti-regresión (`egressAhorroOp138.test.js`):** verificar el parcheo en memoria y blindar los 3 hooks contra futuros re-agregados de polling agresivo.
