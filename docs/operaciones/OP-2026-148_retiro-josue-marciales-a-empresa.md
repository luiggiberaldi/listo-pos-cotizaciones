# OP-2026-148 — Retiro de Josué Marciales y transferencia de cartera a EMPRESA

**Fecha:** 2026-12-23 · **Estado:** ✅ **Ejecutado y verificado en producción el 2026-12-23** (0 migraciones) · **Rama:** `docs/op-148-retiro-josue-marciales` · **Solicitud / commit:** [#155](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/155)

## En resumen

- **Qué se hizo:** se transfirieron los **262 clientes** restantes de `Josué Marciales` (261 activos y 1 inactivo, \$0,00 en Cuentas por Cobrar pendientes) al usuario **`EMPRESA`** (`vendedor_sin_comision`), se desactivó a `Josué Marciales` revocando sus sesiones activas y se eliminaron las **4 comisiones recientes** generadas entre el 18 y el 23 de diciembre (**\$16,01** en total) que ya no le correspondían.
- **Qué significa para el negocio:** toda la cartera que atendía Josué ahora pertenece a **EMPRESA** sin perder historial ni clientes, sus ventas futuras generan **\$0 de comisión** automáticamente y Josué ya no aparece en el corte semanal actual ni en las listas de vendedores activos. Sus 630 despachos históricos y comisiones viejas quedaron intactos en su usuario desactivado para no alterar los cierres de meses anteriores.
- **Estado y siguiente paso:** ejecutado y verificado en producción el 2026-12-23 (mismo procedimiento que [OP-2026-142](OP-2026-142_retiro-wendy-tp-a-david-tp.md)).

---

## 1. Qué cambió para el negocio

- **Transferencia completa de cartera:** los **262 clientes** de `Josué Marciales` (`V-DUAJ`) pasaron a **`EMPRESA`** (`V-JBUW`, rol `vendedor_sin_comision`) en una sola operación atómica, dejando registro individual en `reasignaciones_clientes` y en la cámara de Auditoría 2.0.
- **Historial contable intacto:** los **630 despachos históricos** y las comisiones viejas de meses pasados se conservaron sin cambios en el usuario desactivado de Josué para no descuadrar cierres ni reportes pasados.
- **Limpieza del corte semanal actual (18–23 dic):** se eliminaron **4 comisiones recientes** por **\$16,01** generadas después de que dejó de trabajar (`#5454` por \$8,20 el 18/12, `#5484` por \$1,04 y `#5494` por \$6,42 el 21/12, y una venta de \$17,44 por \$0,35 el 23/12 a las 12:01 p. m. VE).
- **Usuario retirado:** `Josué Marciales` quedó desactivado (`activo = false`) y se revocaron sus sesiones de operador (`230` registros históricos abiertos).

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Respaldo previo:** guardado antes de modificar producción en `construacero-backups/pre-transfer-josue-2026-12-23.json` (incluye ambos usuarios, los 262 clientes completos y las 4 comisiones eliminadas).
- **Verificación en producción (post-cambio):**
  - `Josué Marciales` (`V-DUAJ`): `activo = false`, `0` clientes activos, `0` inactivos, `0` comisiones desde el 18/12.
  - `EMPRESA` (`V-JBUW`): `activo = true`, `rol = vendedor_sin_comision`, `946` clientes activos y `5` inactivos (`951` totales).
  - `Wendy Lozano TP` (`S-GNC5`): `activo = false`, `0` clientes, `0` comisiones desde el 18/12.
- **Probadores automáticos (`OP-2026-105`):**
  - **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto negativo (0 CxC afectadas; reglas de comisiones intactas).
  - **Verificador diario (12:00 a. m.) y Probador nocturno (1:00 a. m.):** sin impacto (corren en staging).
  - **Pruebas automáticas (`vitest`):** sin cambios de código en la app.

---

## 3. Detalle técnico (referencia para la IA)

- **Operaciones en producción (2026-12-23):**
  - `POST /rest/v1/rpc/reasignar_clientes_bulk_atomico`: `p_cuenta_id = '74dd6821-963d-406e-8621-47352e0df27e'`, `p_vendedor_origen = 'd6663eec-1b3b-43c4-a4b9-9cab16bf80a7'`, `p_vendedor_destino = 'bddc4dc1-6692-4420-8959-4639f52f024f'`, `p_mover_comisiones = false`, `p_operador_id = '00000000-0000-0000-0000-000000000000'` → `262` clientes reasignados, `0` comisiones movidas.
  - `PATCH /rest/v1/usuarios?id=eq.d6663eec-1b3b-43c4-a4b9-9cab16bf80a7` → `activo = false`.
  - `PATCH /rest/v1/operator_sessions?operator_id=eq.d6663eec-1b3b-43c4-a4b9-9cab16bf80a7&revoked_at=is.null` → `230` sesiones revocadas.
  - `DELETE /rest/v1/comisiones` sobre 4 IDs del 18–23/12 (`08d78f8b-...`, `ceb1c2cb-...`, `3528512f-...`, `f3f6e9a0-...`) por un total de `\$16.01`.
