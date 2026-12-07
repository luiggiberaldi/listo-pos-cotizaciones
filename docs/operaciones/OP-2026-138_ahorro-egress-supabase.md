# OP-2026-138 — Ahorro de consumo de datos (PostgREST Egress) en Supabase

**Fecha:** 2026-12-07 · **Rama:** `perf/op-138-ahorro-egress-supabase` · **Plan:** [plan](../plans/OP-2026-138_plan-ahorro-egress-supabase.md)
**Estado:** ✅ **Publicado en producción el 2026-12-07** ([PR #144](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/144) · 0 cambios en BD · probado ANTES vs. DESPUÉS en staging: -100 % recargas repetidas en Inicio, Cuarentena y Clientes).

## En resumen

- Tras detectar un consumo de **362 MB en un solo día** (proyección ~10 GB/mes sobre el límite de 5 GB/mes del plan gratis), la auditoría en producción (`pg_stat_statements`) identificó que el ~80 % venía de re-descargar los **1.372 clientes (`1,26 MB`)** en cada abono y de relojes automáticos en Inicio (60 s), Inventario (`refetchOnWindowFocus`) y Cuarentena (45 s).
- Se aplicaron 4 ajustes en los hooks de pantalla para bajar el consumo estimado a **~60–90 MB/día (~2 GB/mes)** sin perder la actualización en vivo de deudas (`OP-2026-061`) ni la privacidad del tablero de Inicio.

## Cambios realizados

1. **`src/hooks/useRealtimeSync.js`:**
   - Nueva función `parchearClienteEnLista(lista, nuevo)`: cuando llega un `UPDATE` en `clientes` por Tiempo Real (por ejemplo, un abono que actualiza `saldo_pendiente`), parchea en caché solo ese cliente (**0 bytes de descarga**) en lugar de volver a descargar los 1.372 clientes.
   - En `cuentas_por_cobrar`, invalida solo `['cuentas-cobrar']` y `['cliente-fresco']` (la lista general ya queda actualizada por el parcheo en memoria).
   - Al volver de segundo plano, solo re-descarga la lista entera de clientes si la app estuvo oculta más de 15 minutos.
2. **`src/hooks/useClientes.js`:**
   - `staleTime` de `useClientes()` subido a 30 min (`gcTime` 60 min), manteniendo la invalidación al instante en altas, ediciones, borrados y reasignaciones.
   - Eliminado `refetchInterval: 45_000` en `useCuarentenaClientes` y `useAvisosCuarentenaVendedor` (`staleTime` 2 min + Tiempo Real).
3. **`src/hooks/useDashboardMetrics.js`:**
   - Eliminado `refetchInterval: 60000` y cambiado `refetchOnWindowFocus` a `false`; `staleTime` y `gcTime` en 2 min manteniendo toda la validación de sesión e identidad del operador.
4. **`src/hooks/useInventario.js`:**
   - `refetchOnWindowFocus: false` y `staleTime` en 2 min (sigue actualizándose al instante por Tiempo Real en cada despacho o ingreso).

## Impacto en probadores y vigilantes automáticos (regla OP-2026-105)

| Probador / Vigilante | ¿Afectado? | Detalle |
|---|---|---|
| **Verificador diario en staging (12:00 a. m.)** | No | Corre en servidor/scripts, no usa hooks de pantalla. |
| **Probador nocturno completo en staging (1:00 a. m.)** | No | No cambia reglas de negocio ni API. |
| **Auditor de saldos y comisiones en producción (2:00 a. m.)** | No | Solo lectura en base de datos. |
| **Pruebas automáticas (`vitest`)** | Sí, actualizadas | Se actualizó `realtimeSync061.test.js` y se agregó `egressAhorroOp138.test.js`. |
| **Avisos programados (`wrangler.toml`)** | No | Sin cambios en tareas programadas. |
