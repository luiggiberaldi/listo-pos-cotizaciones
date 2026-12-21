# OP-2026-145 — Permitir editar o quitar Cobro a destino (COD) en despachos pendientes

**Fecha:** 2026-12-21 · **Estado:** ✅ **Publicado en producción el 2026-12-21** (0 migraciones) · **Rama:** `fix/op-2026-145-cod-pendiente` · **Solicitud / commit:** [#152](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/152)

## En resumen

- **Qué se hizo:** tras auditar el despacho `DES-05487`, se ajustó el candado de seguridad del servidor en `POST /api/despachos/editar-pago` para que, mientras un despacho siga en estado **pendiente** (y sin cobro registrado), sí permita cambiar el monto de **Cobro a destino (COD)** (por ejemplo, dividir en un adelanto en efectivo y el resto COD) o quitar el COD por completo.
- **Qué significa para el negocio:** cuando un despacho todavía no se ha aprobado ni entregado, Administración o Jefe pueden corregir la forma de pago sin que el sistema los bloquee ni los obligue a anular el despacho y volverlo a crear. En despachos ya **aprobados o entregados**, el candado sigue exactamente igual de estricto para proteger Cuentas por Cobrar y comisiones.
- **Estado y siguiente paso:** probado con pruebas automáticas (`42/42`), validado en vivo en **staging** (`5/5`) y **publicado en producción el 2026-12-21** ([#152](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/152), 0 migraciones).

---

## 1. Diagnóstico del caso real (`DES-05487`) y qué cambió para el negocio

- **Qué pasó con `DES-05487` (2026-12-21, hora de Venezuela):**
  - 9:58 a. m.: Eiker Montaner creó `DES-05487` (cliente Ramón Fuentes, total \$226,78) en estado **pendiente** con `Efectivo $` \$226,78.
  - 3:22 p. m.: Gabi lo editó (aún **pendiente**) a `Cobro a destino` por \$226,78.
  - 3:38–3:48 p. m.: Gabi (8 intentos) y Enzo Patti (1 intento) intentaron dividirlo en **\$6,78 Efectivo \$ + \$220,00 Cobro a destino**, pero el servidor rechazó los 9 intentos con *"No se puede cambiar el monto nominal COD desde editar-pago."*
  - 3:51 p. m.: Gabi anuló el despacho con motivo `"error sistema"`. No hubo movimientos en Cuentas por Cobrar ni comisiones (todo limpio).
- **Causa raíz:** la guarda de protección del monto nominal COD no distinguía si el despacho estaba `pendiente` (sin deuda ni comisión creada) o ya `aprobada`/`entregada`.
- **Cómo queda ahora:**
  - En despachos **`pendiente`** (con `cobro_destino_pagado !== true`): se puede cambiar el monto COD (dividir con adelanto) o quitar el COD y pasar a otro método de pago. Sigue prohibido marcarlo como cobrado (`cobro_destino_pagado: true`) desde editar-pago.
  - En despachos **`aprobada`, `despachada` o `entregada`**: el candado permanece 100 % intacto (ni quitar COD ni cambiar monto nominal COD desde editar-pago).

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:**
  - Pruebas automáticas (`vitest`): `42/42` en verde (`cod.test.js` 34/34 con 4 casos nuevos, `auditFase0Op109.test.js` 4/4 y `auditoriaCoberturaOp110.test.js` 4/4) + `vite build` limpio.
  - Prueba en vivo en **staging** (`construacero-staging.luigistorelogistics.workers.dev`, versión `8b88504f-cbc2-4bc6-a5f3-ff96c622623e`): **`5/5 OK`** (dividir COD \$226,78 → \$6,78 Efectivo + \$220 COD en pendiente, verificar guardado en BD, bloquear `cobro_destino_pagado: true` en pendiente, quitar COD en pendiente y mantener el bloqueo en despachos ya despachados; datos de prueba eliminados al finalizar).
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 migraciones).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario en staging (12:00 a. m. L–S):** sin impacto negativo.
  - **Probador nocturno completo en staging (1:00 a. m.):** sin impacto negativo; todos los candados de despachos aprobados/entregados siguen intactos.
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto (en estado `pendiente` no existen cargos en CxC ni filas de comisión).
  - **Pruebas automáticas (`vitest`):** ampliadas en `api/handlers/__tests__/cod.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- `api/handlers/despachos.js` (`handleEditarPagoDespacho`): se introduce `const esPendienteSinCobro = despacho.estado === 'pendiente' && antes?.cobro_destino_pagado !== true` para eximir únicamente el cambio de monto nominal COD y la remoción del COD antes de aprobar, manteniendo siempre el bloqueo contra `cobro_destino_pagado: true` y contra cualquier edición de COD ya cobrado o en estados posteriores a `pendiente`.
- `api/handlers/__tests__/cod.test.js`: 4 nuevos casos unitarios cubriendo el comportamiento en `pendiente` y `aprobada`.
