# OP-2026-128 — Protección contra envíos duplicados en pantallas de inventario, despachos y préstamos (N29 y N43)

**Fecha:** 2026-12-01 · **Tipo:** mejora de seguridad operativa (solo pantallas; sin cambios en base de datos ni servidor) · **Caso:** `OP-2026-128`
**Fallas cerradas:** `N29` (sello único en pantallas críticas) y `N43` (importador CSV sin duplicar filas al reintentar)

---

## En resumen

- **Qué se arregló:** se llevó a producción el "sello único" (como un número de recibo irrepetible que evita que un mismo botón se cobre o aplique dos veces si falla internet) en **8 flujos clave** donde la base de datos y el servidor ya tenían la protección lista, pero la pantalla todavía no enviaba el sello.
- **Dónde aplica ahora:**
  1. **Transformar producto** (cortes, ej. cabilla 12m → 6m).
  2. **Ingreso masivo por lote** (Excel / texto / foto OCR).
  3. **Importar productos desde CSV** (si se corta a mitad y se reintenta, las filas ya creadas no se duplican).
  4. **Movimientos de inventario por lote y reversiones en Kardex** (se corrigió que el conector ignoraba el sello que ya generaba la pantalla).
  5. **Crear, editar y borrar productos** en el catálogo.
  6. **Cambiar estado de despachos** (aprobar, entregar, devolver a pendiente, anular, revertir entrega).
  7. **Devolución parcial e intercambios** de despachos entregados.
  8. **Devolver préstamos físicos** desde la ficha del cliente.
- **Riesgo:** mínimo. No se tocó la base de datos ni las reglas del servidor (que ya aceptaban este sello desde `OP-2026-097`). Si hay un error de validación (por ejemplo, stock insuficiente o falta un dato), el sello se limpia automáticamente para permitir corregir y reenviar.

---

## Qué cambió en detalle

| Archivo | Qué hace el cambio |
|---|---|
| `src/utils/idempotencyKey.js` | Nuevo ayudante compartido con dos piezas: `crearGeneradorClaveIdempotente` (mantiene el mismo sello mientras se reintenta la misma operación y lo renueva al terminar o si cambian los datos) y `claveDeterministica` (genera siempre el mismo sello para la misma fila de un archivo CSV). |
| `src/components/inventario/ModalTransformacion.jsx` | Envía el sello único en cabecera (`Idempotency-Key`) y cuerpo (`idempotencyKey`), añade `Content-Type: application/json`, limpia en éxito o error de validación (`400/403/404/409`) y reinicia al cerrar. |
| `src/components/inventario/IngresoLoteHubModal.jsx` | Envía el sello único estable para el ingreso masivo por lote (`batch-ingest`) y lo limpia al completar o cerrar. |
| `src/components/inventario/ImportadorModal.jsx` | Calcula una clave determinística por fila CSV (`N43`) para que reintentar una importación cortada no cree productos repetidos. |
| `src/hooks/useMovimientosInventario.js` | Corrige `useAplicarMovimientoLote` y `useRevertirMovimiento` para respetar el sello recibido de la pantalla en lugar de inventar uno nuevo en cada llamada. |
| `src/hooks/useInventario.js` | Aplica el generador de sellos en crear, actualizar y borrar producto, respetando claves explícitas como la del importador CSV. |
| `src/hooks/useDespachos.js` y `src/components/despachos/DevolucionParcialModal.jsx` | Envían sello único estable al cambiar estado de despacho (`aprobar`, `entregar`, `devolver`, `anular`) y al registrar devoluciones parciales/intercambios. |
| `src/components/clientes/FichaClienteModal.jsx` | Envía sello único estable al devolver préstamos físicos. |
| `src/utils/__tests__/idempotencyKey.test.js` | 4 pruebas automáticas nuevas que verifican el generador de sellos, la clave determinística y el contrato de envío en los 8 archivos. |

---

## Impacto en los probadores automáticos (regla OP-2026-105)

- **Verificador diario de ventas reales en staging (12:00 a. m. L–S):** sin impacto. No cambia reglas de ventas ni cálculos.
- **Probador nocturno completo en staging (1:00 a. m.) y monitor de Kardex:** sin impacto. Ya probaba transformaciones e inventario con el servidor que acepta `Idempotency-Key`.
- **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto.
- **Avisos programados del servidor (`wrangler.toml`):** sin impacto.
- **Pruebas automáticas de código (`vitest`):** se agregaron 4 pruebas nuevas en `src/utils/__tests__/idempotencyKey.test.js`. Batería completa en verde (`152/152` archivos, `1.441/1.441` pruebas, incluyendo Auditoría 2.0 `auditFase0Op109` y `auditoriaCoberturaOp110`).

---

## Verificación realizada

- **Pruebas automáticas (`vitest`):** `152/152` archivos · `1.441/1.441` pruebas en verde.
- **Compilación de producción (`npm run build`):** `vite build` + Service Worker PWA generados sin errores.
- **Base de datos y servidor:** sin cambios necesarios (todos los endpoints del Worker ya leen `Idempotency-Key` / `idempotencyKey` mediante `resolverIdempotencyKey`).

---

## Estado

- **Publicado en producción el 2026-12-01:** solicitud de cambio [#133](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/133).
