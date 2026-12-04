# OP-2026-131 — "Mis ventas": todo lo comisionable y 100% responsiva en móvil

**Fecha:** 2026-12-04 · **Estado:** ✅ **Publicado en producción (unido a `main` el 2026-12-04)** · **Solicitud / commit:** [#138](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/138)

## En resumen

- **Qué se hizo:** se actualizaron la pantalla **Mis ventas**, su reporte en el servidor y su PDF para incluir **todas las ventas que le generan comisión al vendedor** (propias a sus clientes, de otros vendedores a sus clientes, guardias de sábado en clientes ajenos y respeto a clientes reasignados) y para dejar la vista **100% adaptada a celular** sin tablas que obliguen a deslizar de lado.
- **Qué significa para el negocio:** el vendedor ve en un solo lugar todo lo que realmente le genera comisión, sabe quién atendió cada venta (*Atendido por: Nombre* o *Guardia sábado*), ve sus ventas de cartera que aún están sin comisión (*Sin comisión aún* / *Sin comisión*, Opción A) y puede consultar los totales cómodamente desde el teléfono.
- **Estado y siguiente paso:** publicado en `main` mediante la solicitud [#138](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/138) (sin cambios en base de datos). La carpeta de trabajo aparte fue eliminada tras publicar.

---

## 1. Qué cambió para el negocio

- **Regla completa de ventas y comisiones (Opción A):**
  - Siguen entrando las ventas del vendedor a **sus clientes** y las de **otros vendedores** a **sus clientes**.
  - Ahora también entran las ventas de **guardia de sábado** hechas a clientes ajenos o de `EMPRESA` donde el vendedor recibió comisión.
  - Si un cliente fue **reasignado**, no se le muestran al dueño nuevo ventas viejas cuya comisión pertenece únicamente al vendedor anterior, y al anterior se le conservan las ventas cuya comisión siguió siendo suya.
  - Los despachos de sus clientes con comisión en `$0` (crédito/COD por cobrar, préstamo o donación) siguen visibles con la etiqueta clara **Sin comisión aún** o **Sin comisión**.
  - Cada fila (en pantalla y en PDF) muestra discretamente **Atendido por: [Nombre]** cuando la vendió otro vendedor o **Guardia sábado** cuando fue venta de guardia.
- **Responsividad 100% móvil:**
  - En celular (`< 768 px`), los artículos dentro de cada despacho, el *Resumen por artículo* y el *Resumen por cliente* se ven como **tarjetas compactas** con el **Total siempre visible** (sin deslizar hacia los lados). En tablet y computadora se conservan las tablas.
  - La tarjeta **Comisión** ocupa el ancho completo en celular y destaca en verde suave para no quedar huérfana.
  - El buscador (*Buscar cliente o vendedor*) usa letra de `16 px` en celular para evitar el zoom automático en iPhone y también busca por el vendedor que atendió.
  - Los botones superiores (*Descargar PDF*, *Imprimir*, *Enviar por WhatsApp*) tienen altura táctil cómoda (`40 px`) y ancho equilibrado en teléfonos angostos.

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** pruebas automáticas de servidor, armado de reporte, PDF, contrato móvil y documentación (`vitest`) + compilación de producción (`npm run build`) en `construacero-op131`.
- **Respaldo previo:** No aplica (cero cambios en la base de datos).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario en staging (12:00 a. m.), Probador nocturno completo (1:00 a. m.) y Auditor de saldos y comisiones (2:00 a. m.):** **no se ven afectados** (no consultan `/api/reportes/mis-ventas`).
  - **Pruebas automáticas de código y PDFs (`vitest`):** actualizadas y ampliadas (`misVentas.test.js`, `misVentasPDF.test.js`, `mobileResponsiveContract077.test.js` y `documentacionOp127.test.js`).

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/misVentas.js`: incluye `vendedor_id` en `notas_despacho`, consulta `comisiones` del rango por `cuentaid` para unir despachos con comisión propia (incluyendo guardias de sábado y clientes reasignados) y excluir despachos cuya comisión pertenece únicamente a otro vendedor; resuelve clientes extra y nombres de vendedores en `usuarios`.
- `src/utils/misVentas.js`: agrega `atendidoPor`, `esGuardiaSabado` y `origenComision` en cada despacho del reporte.
- `src/views/MisVentasView.jsx`: vistas móviles `md:hidden` en tarjetas para detalle de artículos, resumen por artículo y resumen por cliente; KPI Comisión `col-span-2 sm:col-span-1`; buscador `text-base sm:text-xs`; etiquetas de origen y estado *Sin comisión aún* / *Sin comisión*.
- `src/services/pdf/misVentasPDF.js`: agrega `Atendido por: ...` y `Guardia sábado` en la cabecera de cada despacho.
- Pruebas actualizadas: `api/handlers/__tests__/misVentas.test.js`, `src/utils/__tests__/misVentas.test.js`, `src/services/__tests__/misVentasPDF.test.js`, `src/utils/__tests__/mobileResponsiveContract077.test.js`.
