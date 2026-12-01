# OP-2026-124 — Corrección en staging de N55, N56, N57, N58 y botón "Reutilizar despacho"

**Fecha:** 2026-12-01 · **Entorno:** Staging (`spupqgkdsgohxxfoxydl`) · **Producción:** sin tocar · **Plan:** [OP-2026-124](../plans/OP-2026-124_plan-correccion-n55-n56-n57-n58.md)

## En resumen

- **Listo y verificado en staging:** se corrigieron **N55** (despachos sin productos), **N56** (cotización aceptada antes de validar), **N57** (devolver/anular despacho aprobado en un solo paso "todo o nada"), **N58** (permisos pantalla vs. servidor, nombre engañoso `esSupervisor` → `esJefe`, mensaje de error, botón muerto y rol real en auditoría) y las **3 fallas encontradas en el botón "Reutilizar despacho"** (`cuenta_id`, campos faltantes y validación de copia).
- **Todas las pruebas pasaron en verde:** 51/51 archivos de pruebas automáticas (**442/442 pruebas**), compilación de staging sin errores, prueba transaccional en vivo en la base de staging para N55 y N57, y **ensayo real de vuelta atrás (rollback)** de la migración `339`.
- **Datos de staging intactos al centavo:** 1.352 clientes, deuda `$84.436,92`, saldo a favor `$675,41`, stock `273.589` unidades y `2.996` despachos, exactamente iguales antes y después.
- **Producción sigue intacta:** falta tu autorización para ejecutar la Fase 5 (portar a `main`, aplicar migración `330` y publicar).

---

## 1. Qué se cambió en staging

### Base de datos de staging — Migración `339` (+ vuelta atrás)
- [339_staging_op124_n55_n57_atomicos.sql](../../construacero-staging/supabase/migrations/339_staging_op124_n55_n57_atomicos.sql)
- [339_staging_op124_n55_n57_atomicos_rollback.sql](../../construacero-staging/supabase/migrations/339_staging_op124_n55_n57_atomicos_rollback.sql)

1. **N55 (`aprobar_despacho_inventario_atomico`):** bloquea la aprobación con `DESPACHO_SIN_PRODUCTOS` si el despacho no tiene ninguna línea en `notas_despacho_items`. *(Despachos con servicios o artículos externos sí siguen pasando.)*
2. **N57 (`revertir_despacho_inventario_atomica`):** unifica en una sola transacción **"todo o nada"** devolver inventario (+Kardex), borrar la deuda CxC del despacho (cuyos disparadores recalculan `saldo_pendiente` y archivan el borrado), borrar la comisión `238b` si existiera (conservando las históricas), actualizar estado/motivo/`flete_pagado = false` y limpiar las marcas de cobro a destino (COD). También valida `flete_pagado` dentro de la base.
3. **Seguridad (OP-085):** permisos de ejecución restringidos exclusivamente a `service_role` (revocados a `PUBLIC`, `anon` y `authenticated`).

### Servidor de staging (`construacero-staging/api/handlers/despachos.js`)
- **N55 y N56 (`handleCrearDespacho`):** ahora lee y valida los productos de la cotización antes de crear el despacho, verifica que la copia a `notas_despacho_items` responda bien (si falla, borra el despacho recién creado) y marca la cotización como `aceptada` **al final**, solo cuando todo salió bien.
- **N57 (`handleCambiarEstadoDespacho`):** envía el motivo y la forma de pago COD limpia a `revertir_despacho_inventario_atomica` y omite los pasos sueltos de CxC, comisión y segundo `PATCH` cuando la base confirma `finanzas_revertidas = true`.
- **N58:** corrige el mensaje de error *"Solo un supervisor o administración..."* → *"Solo administración o jefe..."* y cambia el rol fijo `'supervisor'` en la auditoría de `ACTUALIZAR_DESPACHO` por el rol real del operador (`operador.rol`).
- **Botón "Reutilizar despacho" (`handleReciclarDespacho`):** filtra por `cuenta_id`, guarda `cuenta_id`, `corte_usd`, `vehiculo_id` y `origen` en la cotización nueva, comprueba la copia de productos (borrando la cotización vacía si falla) y alinea el permiso de `supervisor` a sus propios despachos.

### Pantallas de staging (`DespachoCard.jsx` y `CotizacionCard.jsx`)
- **N58:** renombra `esSupervisor` → `esJefe` (`perfil?.rol === 'jefe'`), alinea `canReciclar` exactamente con el servidor (`administracion`, `jefe`, `desarrollador` en cualquiera; `vendedor`, `vendedor_sin_comision`, `supervisor` en los propios), alinea `canAnular`/`canDevolver` y elimina el botón muerto "Marcar entregada" en `CotizacionCard.jsx`.

---

## 2. Verificación ejecutada en staging

| Prueba | Resultado | Evidencia |
|---|---|---|
| Respaldo previo de staging | **OK** | `construacero-backups/op-2026-124-staging-precheck/` (`totales-antes.json`, `funciones-antes.json`). |
| Pruebas automáticas (`vitest` en staging) | **51/51 archivos · 442/442 pruebas OK** | Incluye 5 pruebas nuevas en [op124N55N56N57N58.test.js](../../construacero-staging/api/handlers/__tests__/op124N55N56N57N58.test.js). |
| Compilación de staging (`vite build`) | **OK (0 errores)** | Bundle + Service Worker `dist/sw.js` generados limpiamente. |
| Prueba SQL en vivo N55 + N57 en staging (con `ROLLBACK`) | **OK (0 residuos)** | Confirmó rechazo `DESPACHO_SIN_PRODUCTOS` en despacho vacío y reversión atómica completa (+stock, −CxC, −comisión 238b, motivo y COD). |
| Ensayo de vuelta atrás (`339_rollback.sql` → `339.sql`) | **OK** | Restauró firma de 5 parámetros y volvió a aplicar la de 8 parámetros sin errores. |
| Cuadre de totales de staging antes vs. después | **Exacto al centavo** | `1.352` clientes · deuda `$84.436,92` · favor `$675,41` · stock `273.589` · `2.996` despachos. |

---

## 3. Impacto en probadores automáticos (OP-2026-105) y Auditoría 2.0 (OP-2026-110)

- **Probador nocturno (`staging-e2e-nightly.yml`):** sin roturas; su paso `stepReciclarDespacho` ahora recibe una cotización completa con `cuenta_id`, `corte_usd`, `vehiculo_id` y `origen`.
- **Verificador diario y Auditor de saldos (`auditor-saldos-main.yml`):** sin impacto negativo; N57 reduce el riesgo de deudas fantasma.
- **Auditoría 2.0:** no se crean tablas ni acciones nuevas fuera de `auditoria_catalogo`; se corrige `ACTUALIZAR_DESPACHO` para registrar el rol real del operador.

---

## 4. Preparación para producción (Fase 5 lista — pendiente de autorización)

Todo quedó portado y verificado en esta misma rama (`plan/op-124-correccion-n55-n58`), **sin haber tocado todavía la base de producción ni publicado en vivo**:

- **Respaldo previo solo lectura de producción:** guardado en `construacero-backups/op-2026-124-prod-precheck/` (`1.335` clientes · deuda `$81.275,34` · saldo a favor `$945,07` · `493` productos / `265.609` unidades · `2.969` despachos · definición exacta de `aprobar_despacho_inventario_atomico` y `revertir_despacho_inventario_atomica`, idénticas byte por byte a staging).
- **Migración de producción lista:** [330_op124_n55_n57_atomicos.sql](../../supabase/migrations/330_op124_n55_n57_atomicos.sql) y su vuelta atrás [330_op124_n55_n57_atomicos_rollback.sql](../../supabase/migrations/330_op124_n55_n57_atomicos_rollback.sql).
- **Código principal portado:** `api/handlers/despachos.js`, `src/components/despachos/DespachoCard.jsx`, `src/components/cotizaciones/CotizacionCard.jsx` y pruebas [op124N55N56N57N58.test.js](../../api/handlers/__tests__/op124N55N56N57N58.test.js).
- **Verificación sobre el código principal:** **151/151 archivos · 1.437/1.437 pruebas en verde** (incluye `auditFase0Op109.test.js`, `auditoriaCoberturaOp110.test.js` y las 5 pruebas nuevas de OP-2026-124) + compilación `vite build` sin errores.

### Pasos finales cuando tú autorices publicar
1. Aplicar migración `330_op124_n55_n57_atomicos.sql` en producción (`oyfyuszgjwcepjpngclv`) y confirmar que los totales siguen idénticos al centavo.
2. Subir la rama a GitHub y abrir la solicitud de cambio (PR) para que tú la apruebes.
3. Verificar despliegue en Vercel + Worker y correr el Auditor de saldos ("todo consistente").
