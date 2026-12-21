# OP-2026-146 — Quitar botón redundante "Registrar cobro / abono COD" del pie de la tarjeta de despacho

**Fecha:** 2026-12-21 · **Estado:** ✅ **Publicado en producción el 2026-12-21** (0 migraciones) · **Rama:** `fix/op-2026-146-quitar-abono-cod-pie` · **Solicitud / commit:** [#153](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/153)

## En resumen

- **Qué se hizo:** se excluyó la acción `Registrar cobro / abono COD` (y `Registrar otro abono COD`) del pie inferior de la tarjeta de despacho (`DespachoCard.jsx`), dejándola únicamente en el menú de tres puntos (kebab `⋮`) de la esquina superior derecha.
- **Qué significa para el negocio:** la tarjeta de despacho queda más limpia y sin botones duplicados; la opción de registrar cobros o abonos COD sigue disponible en el menú `⋮` con exactamente el mismo funcionamiento.
- **Estado y siguiente paso:** publicado en producción el 2026-12-21 ([#153](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/153), 0 cambios en servidor ni base de datos).

---

## 1. Qué cambió para el negocio

- Antes, el filtro del pie de la tarjeta excluía el nombre viejo (`"Marcar COD como pagado"`). Al renombrarse a `"Registrar cobro / abono COD"` / `"Registrar otro abono COD"`, el botón volvió a aparecer duplicado debajo de `Imprimir` / `Descargar`.
- Ahora el filtro también excluye `abono cod`, dejando la acción únicamente dentro del menú `⋮`.

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** verificación de sintaxis y compilación (`vite build`).
- **Respaldo previo:** No aplica (cambio solo visual en pantalla; 0 cambios en base de datos ni en el servidor).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario (12:00 a. m.), Probador nocturno (1:00 a. m.) y Auditor de saldos (2:00 a. m.):** sin impacto.
  - **Pruebas automáticas (`vitest`):** sin impacto (el modal `ConciliarCodModal` y las pruebas de navegador no dependen del botón del pie).

---

## 3. Detalle técnico (referencia para la IA)

- `src/components/despachos/DespachoCard.jsx`: se agrega `!label.includes('abono cod')` al filtro de `bottomActions`.
