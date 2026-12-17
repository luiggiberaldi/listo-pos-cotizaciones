# OP-2026-143 — Auditoría profunda y ahorro de consumo de datos (Egress) en Supabase (Nivel 1 + Nivel 2)

**Fecha:** 2026-12-16 · **Estado:** Listo para publicar en producción (PR [#149](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/149) abierto; producción sin tocar) · **Rama:** `perf/op-143-ahorro-egress-nivel-1-2` · **Solicitud / commit:** [#149](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/149) · `d2af7bf0`

## En resumen

- **Qué se hizo:** se auditó a fondo el consumo real de datos de producción (`10.674` peticiones el 16-dic; promedio `~225 MB/día` laboral, proyectado a `~5,85 GB/mes` sobre el límite de `5 GB/mes` del plan gratis) y se aplicaron 6 mejoras seguras (Nivel 1 + Nivel 2) en pantallas y servidor (Worker), con **0 cambios en la base de datos**.
- **Qué significa para el negocio:** las búsquedas en Despachos y Cotizaciones pasan de descargar **~1 MB en 1,4 s** a **0,2–26 KB en 0,15 s** (**hasta 99,98 % menos datos y 6–9× más rápido**), se eliminan las re-descargas masivas de los 1.424 clientes y 503 productos en todos los equipos de la oficina, y se estima bajar el consumo a **~40–65 MB/día (~1,1–1,7 GB/mes)** sin perder actualización en vivo ni seguridad.
- **Estado y siguiente paso:** implementado y verificado en carpeta de trabajo aislada y contra **staging** (`spupqgkdsgohxxfoxydl`). Pendiente de autorización del dueño para abrir solicitud de cambio y publicar en producción.

---

## 1. Hallazgos de la auditoría real en producción (16-dic-2026)

- Los domingos (6 y 13-dic) marcaron `~0 MB`: **los respaldos nocturnos y vigilantes automáticos no causan el exceso**. Casi el 100 % del consumo ocurre en horario laboral (8:00 a. m. – 5:00 p. m.).
- **Culpable #1 (~70–80 % del gasto): Lista completa de 1.424 clientes (`965 KB`) descargada 187 veces en un día:**
  - *Hueco que anuló `OP-2026-138`:* `useDespachos.js` (4 mutaciones) y `useCuentasCobrar.js` (6 mutaciones) seguían invalidando `['clientes']` y emitiendo `broadcastEntidad('clientes')` en cada despacho/abono, obligando a todos los equipos abiertos a bajar ~1 MB.
  - *Buscador sin filtro SQL:* `GET /api/clientes?busqueda=...` descargaba los 1.424 clientes completos desde Supabase (incluso al buscar un número de despacho como `5091`) y recién después filtraba en JavaScript.
- **Culpable #2: Catálogo de 503 productos (`328 KB`) descargado 330 veces en un día:**
  - Cualquier cambio en `notas_despacho` disparaba dos recargas seguidas de todo el inventario en todos los equipos (`broadcast` + `postgres_changes`), incluso sin cambios de stock (crear despacho pendiente, asignar transportista, editar pago o marcar entregado).
- **Culpable #3: Transportistas (`467` activos, `340 KB` con `select=*`) descargados 76 veces + 23 cambios de PIN/día** que borraban toda la memoria local (`queryClient.clear()`).

## 2. Qué cambió (Nivel 1 + Nivel 2, 0 cambios en BD)

1. **Cerrar hueco de clientes (`src/hooks/useDespachos.js`, `src/hooks/useCuentasCobrar.js`):** se quitó `'clientes'` de las invalidaciones y avisos masivos en cambios de despacho y abonos; los saldos se parchean en memoria (0 bytes) vía `OP-2026-138` y la ficha abierta se refresca con `['cliente-fresco']` (< 1 KB).
2. **Búsqueda filtrada directo en Supabase (`api/handlers/clientes.js`, `useDespachos.js`, `useCotizaciones.js`):** nueva función `construirFiltroBusquedaClientes` (tolerante a tildes y RIF normalizado) + modo liviano `&soloIds=1` cuando Despachos/Cotizaciones solo necesitan los IDs coincidentes.
3. **Inventario solo cuando cambia el stock + deduplicación (`src/hooks/useRealtimeSync.js`, `src/hooks/useVentaRapida.js`):** `despachos` actualiza `stock_por_aprobar` sin arrastrar los 503 productos; `despachoCambioStock(payload)` filtra eventos WAL sin cambio real de stock; `debeOmitirPorBroadcastReciente` evita la doble descarga dentro de 3 s; Venta Rápida emite `broadcastEntidad` al instante.
4. **Transportistas livianos (`src/utils/transportistaSchema.js`, `src/hooks/useTransportistas.js`):** nuevo `TRANSPORTISTA_SELECT_SELECTOR` en selectores (`!paginado`) en vez de `select=*` y caché de 30 min (`gcTime` 60 min).
5. **Cambio de PIN conservando catálogos públicos (`src/store/useAuthStore.js`):** `limpiarCachePrivadaAlCambiarOperador` purga siempre todo lo privado o sensible por rol (`clientes`, `inventario`, `despachos`, `comisiones`, `cuentas-cobrar`, `dashboard_metrics`, `usuarios`, reportes) pero conserva catálogos compartidos (`transportistas`, `vehiculos`, `config_negocio`, `categorias`). Al cerrar sesión o cambiar de cuenta se borra todo.

## 3. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Benchmark real ANTES vs. DESPUÉS en staging (`spupqgkdsgohxxfoxydl`, 1.425 clientes y 469 transportistas):**

| Consulta en staging | ANTES | DESPUÉS | Ahorro / Velocidad |
|---|---:|---:|---|
| Buscar número `"5091"` en clientes | 957,5 KB (`1.409 ms`) | **0,22 KB** (`162 ms`) | **-99,98 % datos · 8,7× más rápido** |
| Buscar `"ferreteria"` en clientes | 957,5 KB (`1.409 ms`) | **4,44 KB** (`151 ms`) | **-99,54 % datos · 9,3× más rápido** |
| Buscar `"jose"` (incl. `"José"`) | 957,5 KB (`1.409 ms`) | **26,29 KB** (`233 ms`) | **-97,25 % datos · 6,0× más rápido** |
| Selector de 469 transportistas | 342,1 KB (`select=*`) | **143,8 KB** (columnas exactas) | **-58,0 % datos** |

- **Pruebas automáticas:** nueva suite `src/utils/__tests__/egressAhorroOp143.test.js` (`12/12` en verde) + suites relacionadas (`egressAhorroOp138`, `realtimeSync061`, `realtimeSyncOp135`, `busquedaSinLimites025`, `transportistaSchema`, `op087StockPorAprobar`) + batería completa `vitest` y compilación `npm run build`.
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario en staging (12:00 a. m.):** sin impacto (corre scripts de servidor sin hooks de pantalla).
  - **Probador nocturno completo en staging (1:00 a. m.):** sin impacto (mismas reglas de negocio y contratos API; `GET /api/clientes?busqueda=...` conserva la misma respuesta JSON).
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto (solo lectura en BD).
  - **Pruebas automáticas (`vitest`):** ampliadas con `src/utils/__tests__/egressAhorroOp143.test.js`.
  - **Avisos programados (`wrangler.toml`):** sin cambios.

---

## 4. Detalle técnico (referencia para la IA)

- Archivos modificados: `api/handlers/clientes.js`, `src/hooks/useDespachos.js`, `src/hooks/useCotizaciones.js`, `src/hooks/useCuentasCobrar.js`, `src/hooks/useRealtimeSync.js`, `src/hooks/useVentaRapida.js`, `src/utils/transportistaSchema.js`, `src/hooks/useTransportistas.js`, `src/store/useAuthStore.js`.
- Pruebas agregadas: `src/utils/__tests__/egressAhorroOp143.test.js`.
- Documentación actualizada: `docs/operaciones/OP-2026-143_auditoria-y-ahorro-egress-supabase.md`, `docs/operaciones/REGISTRO.md`, `docs/ESTADO-ACTUAL.md`.
