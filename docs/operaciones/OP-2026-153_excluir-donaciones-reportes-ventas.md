# OP-2026-153 — Excluir donaciones del monto final de los reportes de ventas

**Fecha:** 2026-12-29 · **Estado:** Publicado en producción 2026-12-29 (0 migraciones) · **Solicitud / commit:** [#161](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/161)

## En resumen

- **Qué se hizo:** se ajustaron los 4 reportes de ventas (pantallas y PDFs) para que las **donaciones ya no se sumen** al monto final vendido ni al cálculo de *Caja Real*. En su lugar, cuando existen donaciones en el período, aparece una **línea informativa aparte** con el monto donado para control.
- **Qué significa para el negocio:** los totales de ventas en los reportes ahora reflejan ventas reales, evitando que la mercancía donada infle los ingresos ni el efectivo líquido reportado. También soporta pagos mixtos (por ejemplo, parte donada y parte pagada por Zelle): solo se descuenta la parte donada.
- **Ojo (diferencia con Inicio):** la pantalla de Inicio sigue sacando el despacho **completo** cuando tiene cualquier parte donada y suma con flete; los reportes solo sacan la **parte donada**. Por eso, con donaciones mixtas, Inicio y Reportes no tienen por qué dar exactamente igual (ya no coincidían antes por el flete).
- **Estado:** publicado en producción el 2026-12-29 mediante la solicitud [#161](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/161) (0 cambios en la base de datos).

---

## 1. Qué cambió para el negocio

- **Reporte de Ventas (Administración / Gerencia y su PDF):**
  - **Ventas Netas (Sin Flete)**, totales por vendedor, cliente, producto y categoría ya no incluyen el monto donado (tanto si el despacho fue 100 % donación como si fue mixto). Los despachos 100 % donados tampoco inflan el conteo de despachos de venta ni distorsionan el ticket promedio.
  - En **Formas de pago**, `TOTAL RECAUDADO` y `Caja Real (Dinero Fresco Líquido Ingresado)` excluyen `Donación`.
  - Cuando hubo donaciones en el período, se muestra una línea informativa morada aparte: *"Donaciones (informativo, no suma a ventas ni a caja)"* (debajo de las tarjetas, al pie de Formas de pago y en el PDF).
- **Reporte Detallado de Vendedores (Supervisores / Jefe y su PDF):**
  - Excluye donaciones del total vendido global y por vendedor/cliente/producto, y muestra aparte la línea informativa de donaciones del período.
- **Ventas del día (Logística — hoja de los sábados y su PDF):**
  - `TOTAL VENDIDO` ya no suma donaciones (antes solo se excluían de *Dinero que entró*).
  - En el Resumen aparece la línea aparte *"Donaciones (informativo, no suma al total)"* cuando hubo donaciones ese día, separada de *Otros (cruce…)*.
- **Mis ventas (Vendedores y su PDF):**
  - El total vendido, el resumen por cliente y el resumen por artículo excluyen donaciones, y se muestra la línea informativa aparte debajo de los totales.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** batería completa de `vitest` y compilación (`npm run build`) en la carpeta de trabajo, con 8 pruebas en `donacionReportesOp153.test.js` (donación 100 %, mixta, monto informativo único, separación de formas de pago, Ventas del día y Mis ventas). **Fallas ajenas a este caso:** 8 pruebas fallan igual en `origin/main` sin estos cambios (comprobado guardando los cambios aparte y corriendo esas pruebas): `documentacionOp127` (enlace roto previo a `../plans/OP-2026-141_plan-cotizar-sin-cliente.md`), `clientesPropiedadOp113` (4), `op124N55N56N57N58` (1), `fleteEstadoDestinoContract` (2) y `medirRendimientoServerTiming` (no carga). No se tocaron aquí; quedan como pendiente aparte.
- **Reauditoría (2026-12-29):** se corrigieron (1) filas de tablas/PDF que aún mostraban el monto donado y no cuadraban con el total, (2) la línea informativa de donaciones mostraba dos cifras distintas en la misma pantalla (con y sin flete): ahora usa siempre lo pagado con "Donación", igual que Formas de pago, y (3) en Ventas del día, "Otros (cruce…)" restaba la donación calculada en vez de la pagada.
- **Qué se ve distinto en filas:** en "Ventas del día" una nota donada muestra el pago en "Otros $" pero "Total $" en 0 (con nota morada "Donación … no suma"); en "Mis ventas" el detalle de artículos conserva su precio original y el total del despacho muestra solo lo vendido; en el PDF de ventas el conteo "despachos" por vendedor no cuenta las donaciones 100 %, aunque se listan marcadas "(Donación)".
- **Respaldo previo:** No aplica (0 cambios en la base de datos ni migraciones).
- **Probadores automáticos:**
  - **Verificador diario en staging (`verificador-diario-staging.mjs`):** importa directamente `construirVentasDia`, por lo que sus totales diarios de ventas automáticamente dejarán de sumar donaciones (comportamiento consistente y sin roturas de campos).
  - **Auditor de saldos y comisiones en producción (`auditor-saldos-main.mjs`):** sin impacto (ya excluía donaciones desde antes).
  - **Probador nocturno completo (`staging-e2e-nightly.yml`):** sin impacto.
  - **Pruebas automáticas (`vitest`):** actualizadas 2 aserciones de `misVentas.test.js` por el campo nuevo `donacionesUsd: 0` en el resumen, y agregada la batería `donacionReportesOp153.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- **Nueva utilidad compartida:** `src/utils/donacionReportes.js` (`esMetodoDonacion`, `desglosarDonacionDespacho`, `separarDonacionesFormaPago`), reutilizando `fraccionDonada` de `src/utils/donacionDevolucion.js`.
- **Reportes y pantallas actualizadas:**
  - `src/hooks/useReporteVentas.js`, `src/views/ReportesView.jsx`, `src/components/reportes/KpiCards.jsx`, `src/services/pdf/comisionesPDF.js`.
  - `src/hooks/useReporteVendedores.js`, `src/views/ReporteVendedoresView.jsx`, `src/services/pdf/reporteVendedoresPDF.js`.
  - `src/utils/ventasDia.js`, `src/components/reportes/TabVentasDia.jsx`, `src/services/pdf/ventasDiaPDF.js`.
  - `src/utils/misVentas.js`, `src/views/MisVentasView.jsx`, `src/services/pdf/misVentasPDF.js`.
- **Pruebas:** `src/utils/__tests__/donacionReportesOp153.test.js` (nueva) y `src/utils/__tests__/misVentas.test.js` (actualizada).
- **Base de datos / Worker:** sin cambios en SQL ni migraciones.
