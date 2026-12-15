# OP-2026-142 — Retiro de Wendy Lozano TP, transferencia de cartera y renombrado de EMPRESA a David TP

**Fecha:** 2026-12-14 · **Estado:** Aplicado en producción (datos) y publicado en rama · **Solicitud / commit:** —

## En resumen

- **Qué se hizo:** se transfirieron los **491 clientes** de `Wendy Lozano TP` (489 activos y 2 inactivos, incluidas 4 deudas por \$18,136.53 y 10 saldos a favor por \$146.84) al usuario de la empresa (`vendedor_sin_comision`), se desactivó a `Wendy Lozano TP` sin borrar su historial y se renombró el usuario `EMPRESA` a **`David TP`**.
- **Qué significa para el negocio:** toda la cartera que atendía `Wendy Lozano TP` pasa ahora a `David TP` sin perder ni un centavo de saldos ni historial, y sus futuras ventas no generan comisión. Las 821 comisiones históricas sin pagar (\$16,033.98) quedaron congeladas en el usuario desactivado para no ensuciar la cuenta de `David TP`. Además, se ajustó la pantalla de Personal para que encuentre a `David TP` por su rol (`vendedor_sin_comision`) y no dependa del nombre anterior `EMPRESA`.
- **Estado y siguiente paso:** el cambio en la base de datos de producción ya fue aplicado y verificado con el Auditor de saldos (`0 clientes divergentes`). El ajuste de código para Personal y esta documentación quedan listos para publicarse en `main`.

---

## 1. Qué cambió para el negocio

- **Transferencia completa de clientes:** los 491 clientes de `Wendy Lozano TP` pasaron a `David TP` en una sola operación atómica, dejando registro individual en `reasignaciones_clientes` y en la cámara de Auditoría 2.0.
- **Deudas y saldos intactos:** los 4 clientes con deuda (\$18,136.53: *Ferretería El Punto Amarillo*, *Juan Carlos Medrano*, *Otilio Diaz*, *REYKAR A.S.E*) y los 10 clientes con saldo a favor (\$146.84) conservan sus saldos, vencimientos e historial intactos; ahora aparecen bajo la cartera activa de `David TP`.
- **Comisiones históricas congeladas:** se eligió explícitamente **no mover** las 821 comisiones históricas (\$16,033.98) de `Wendy Lozano TP` hacia `David TP`.
- **Usuario retirado sin borrar historial:** `Wendy Lozano TP` (`S-GNC5`) quedó desactivada (`activo = false`) para conservar los 808 despachos entregados y más de 4,890 registros de auditoría. El usuario vendedor activo `Wendy Lozano` (`V-ZHXD`) no se tocó.
- **Nuevo nombre `David TP`:** el usuario `EMPRESA` (`V-JBUW`, rol `vendedor_sin_comision`) pasó a llamarse `David TP`, manteniendo intactos su código, rol sin comisión y permisos (`editar_precios_cotizacion` y `cotizar_sin_cliente`).
- **Verificación del respaldo diario (`OP-2026-136`):** se comprobó que el flujo *Respaldo diario cifrado — principal* en GitHub Actions lleva 8 corridas consecutivas en verde (del 6 al 13 de diciembre, ~48 s cada una).

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Respaldo previo:** guardado antes de tocar producción en `construacero-backups/pre-transfer-wendy-tp-2026-12-15T00-43-23.json` (incluye estado previo de ambos usuarios y los 491 clientes).
- **Verificación en producción (post-cambio):**
  - `Wendy Lozano TP`: `activo = false`, `0` clientes, `\$0.00` deuda.
  - `David TP`: `activo = true`, `rol = vendedor_sin_comision`, `674` clientes totales (`670` activos), deuda consolidada `\$73,349.74`, saldo a favor `\$602.85`.
  - **Auditor de saldos (`scripts/auditor-saldos-main.mjs`):** `✅ SALDOS: 0 clientes divergentes` y `✅ PAGOS DE MÁS: 0 clientes nuevos`.
- **Pruebas automáticas:** verificación con `vitest` (incluyendo `documentacionOp127.test.js`).
- **Impacto en probadores automáticos (`OP-2026-105`):**
  - **Auditor de saldos y comisiones (`auditor-saldos-main.yml`):** no afectado; valida por rol `vendedor_sin_comision`, no por el nombre visible.
  - **Verificador diario (`verificador-diario-staging.yml`) y Probador nocturno (`staging-e2e-nightly.yml`):** no afectados; usan usuarios propios de staging y reglas por rol.
  - **Pantalla de Personal (`PersonalView.jsx` y `api/handlers/clientes.js`):** sí buscaban el texto literal `EMPRESA`; corregido en este caso para buscar por `rol = vendedor_sin_comision` (con respaldo por nombre `EMPRESA`).

---

## 3. Detalle técnico (referencia para la IA)

- **Operación en producción (transacción única):**
  - `public.reasignar_clientes_bulk_atomico('74dd6821-963d-406e-8621-47352e0df27e', '5ec8c63b-c96d-46f2-b95e-16420d15d726', 'bddc4dc1-6692-4420-8959-4639f52f024f', ..., false, '00000000-0000-0000-0000-000000000000')` → `491` clientes reasignados, `0` comisiones movidas.
  - `UPDATE public.usuarios SET activo = false WHERE id = '5ec8c63b-c96d-46f2-b95e-16420d15d726'`.
  - `UPDATE public.usuarios SET nombre = 'David TP' WHERE id = 'bddc4dc1-6692-4420-8959-4639f52f024f'`.
- **Archivos de código y documentación modificados:**
  - `api/handlers/clientes.js` (búsqueda del usuario de empresa para `tipo_cliente === 'personal'` por `rol=eq.vendedor_sin_comision`, con respaldo `nombre=ilike.EMPRESA`).
  - `src/views/PersonalView.jsx` (búsqueda de `empresaUser` por `rol === 'vendedor_sin_comision'` con respaldo `nombre === 'EMPRESA'`).
  - `docs/ESTADO-ACTUAL.md`, `docs/operaciones/REGISTRO.md`, `docs/operaciones/OP-2026-142_retiro-wendy-tp-a-david-tp.md`.
