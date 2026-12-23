# OP-2026-147 — Corrección de "Error al cargar datos" en Reporte de Vendedores

**Fecha:** 2026-12-23 · **Estado:** En revisión (listo para publicar; 0 migraciones) · **Rama:** `fix/op-147-reporte-vendedores-descuentos` · **Solicitud / commit:** [#154](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/154)

## En resumen

- **Qué se hizo:** se corrigió el fallo que bloqueaba la pantalla *Reporte de Vendedores* cada vez que había al menos una venta en el período elegido, además de completar los identificadores necesarios para que los descuentos por artículo se emparejen bien en *Reporte de Vendedores* y *Reporte de Ventas*.
- **Qué significa para el negocio:** *Reporte de Vendedores* vuelve a abrir con normalidad en `Hoy`, `Esta semana`, `Este mes`, `Mes anterior` y `Trimestre` (y habilita de nuevo *Exportar Reporte*), sin tocar la base de datos ni el dinero/comisiones guardados.
- **Estado y siguiente paso:** cambio listo en su propia rama y solicitud de cambio (pendiente de aprobación y publicación en producción). Queda como mejora opcional aparte agregar el permiso de lectura del rol `jefe` sobre `despacho_descuentos` si se desea ver descuentos por artículo restados también en el desglose por producto para el rol Jefe.

---

## 1. Qué cambió para el negocio

- **Causa del error reportado por Gabi:** desde el paquete de arreglos de PDFs ([OP-2026-106](OP-2026-106_publicacion-pdfs-integral-y-factura-bs.md)), la pantalla *Reporte de Vendedores* le pasaba un número suelto (el monto de descuento del despacho) a una pieza que esperaba una **lista de descuentos**. Al existir al menos un despacho con artículos, el navegador se detenía de inmediato y mostraba **"Error al cargar datos"**.
- **Solución aplicada (solo en la app, sin tocar la base de datos):**
  1. *Reporte de Vendedores* ahora pasa la lista real de descuentos de cada despacho.
  2. Tanto *Reporte de Vendedores* como *Reporte de Ventas* ahora piden el identificador del artículo (`id`) y el vínculo del descuento (`despacho_item_id`) para poder restar correctamente los descuentos en el desglose por producto.
  3. La función de descuentos ahora se protege si alguna vez recibe un dato vacío o que no sea una lista, evitando que la pantalla vuelva a romperse.
- **Hallazgo secundario documentado (sin cambio en BD en este caso):** la regla de permisos de la tabla `despacho_descuentos` (`068_despacho_descuentos.sql`) no incluye al rol `jefe`. Eso no produce ningún error en pantalla, pero hace que para el rol Jefe la lista de descuentos por artículo llegue vacía hasta agregar una migración futura.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** `reporteVendedoresDescuentosOp147.test.js` (`2/2`), `reporteDescuentos.test.js` (`9/9`), `auditoriaCoberturaOp110.test.js` (`4/4`) y compilación de producción (`vite build` + PWA, 84 archivos precacheados) en verde. En `src/utils/__tests__/` pasaron `86/88` suites (`808/810` pruebas; los 2 fallos son preexistentes y ajenos a este cambio: `fleteEstadoDestinoContract.test.js` y `medirRendimientoServerTiming.test.js`). En `documentacionOp127.test.js`, OP-2026-147 pasó todas sus validaciones (solo reportó un enlace roto preexistente de OP-2026-141).
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario de ventas reales en staging (12:00 a. m.):** sin impacto negativo.
  - **Probador nocturno completo en staging (1:00 a. m.):** sin impacto negativo.
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto (no se tocaron tablas ni reglas contables).
  - **Pruebas automáticas (`vitest`):** ampliadas con [`reporteVendedoresDescuentosOp147.test.js`](../../src/utils/__tests__/reporteVendedoresDescuentosOp147.test.js) y nuevos casos en [`reporteDescuentos.test.js`](../../src/utils/__tests__/reporteDescuentos.test.js) para impedir que este fallo vuelva a ocurrir.

---

## 3. Detalle técnico (referencia para la IA)

- `src/hooks/useReporteVendedores.js`:
  - Se agrega `id` al `SELECT` de `notas_despacho_items` y `despacho_item_id` al `SELECT` de `despacho_descuentos`.
  - Se agrupa `despachoDescuentos` con `agruparPor(despachoDescuentos, 'despacho_id')` y se pasa `descsDelDespacho` a `aplicarDescuentosItems(...)` en lugar de `Number(d.descuento_usd || 0)`.
- `src/hooks/useReporteVentas.js`:
  - Se agrega `id` al `SELECT` de `notas_despacho_items` y `despacho_item_id` al `SELECT` de `despacho_descuentos`.
- `src/utils/reporteDescuentos.js`:
  - `aplicarDescuentosItems` valida `Array.isArray(items)` y `Array.isArray(descuentos)` antes de iterar y usa `else if (dd.cotizacion_item_id)` para evitar doble descuento cuando una fila tiene ambos IDs.
- Pruebas: `src/utils/__tests__/reporteVendedoresDescuentosOp147.test.js` y `src/utils/__tests__/reporteDescuentos.test.js`.
