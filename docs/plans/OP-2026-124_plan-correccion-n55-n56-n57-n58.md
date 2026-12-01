# OP-2026-124 — Plan para corregir N55, N56 y N57, y comprobar y ajustar N58 (staging → producción)

**Fecha:** 2026-12-01 · **Tipo:** Plan de corrección (propuesta, sin cambios aplicados todavía) · **Caso:** OP-2026-124 · **Origen:** Auditoría [OP-2026-122](../operaciones/OP-2026-122_diagrama-flujos-y-auditoria.md) y verificación profunda en código.

## En resumen

- Este plan corrige **tres fallas reales** detectadas en los despachos (**N55**, **N56** y **N57**) y **comprueba en pantalla y corrige** lo que sí está desalineado en los botones por rol (**N58**).
- **Todo se hace y se prueba primero en staging** (la copia de pruebas). **Producción no se toca** hasta que todas las pruebas estén en verde y tú des autorización explícita para publicar.
- Durante la revisión previa del código confirmamos que **N55, N56 y N57 son 100 % reales**, y que en **N58** hubo **2 falsas alarmas** en el informe anterior (por una etiqueta vieja llamada `esSupervisor` que en realidad significa `jefe`), más **3 ajustes reales** que sí conviene hacer.
- **Riesgo controlado:** cada cambio en la base de datos lleva copia de seguridad previa y un guion de vuelta atrás probado antes de pasar a producción.

## Glosario rápido

- **Staging:** la copia de pruebas del sistema donde experimentamos sin tocar clientes ni ventas reales.
- **Producción:** el sistema real que usa la empresa todos los días.
- **Transacción ("todo o nada"):** varios cambios en la base de datos que se guardan juntos; si uno falla, no se guarda ninguno (como una transferencia bancaria).
- **Migración:** actualización ordenada de las reglas o funciones internas de la base de datos. Siempre lleva un archivo de **vuelta atrás (rollback)** por si hiciera falta deshacerla.

---

## Alcance: qué entra y qué NO entra

### Qué SÍ entra en este plan
1. **N55 (Importante):** impedir que se cree o apruebe un despacho sin productos (evita aprobar sin descontar inventario).
2. **N56 (Menor):** marcar la cotización como "aceptada" **al final**, solo cuando el despacho y sus productos se guardaron bien.
3. **N57 (Importante):** convertir "devolver o anular un despacho **aprobado**" en una sola operación **"todo o nada"** (inventario + deuda CxC + saldo del cliente + comisión + motivo + limpieza de cobro a destino), igual que ya funciona para despachos entregados.
4. **N58 (Menor):** comprobar en pantalla con cada rol qué botones aparecen vs. qué permite el servidor, y corregir las desalineaciones reales (botón "Reutilizar", etiqueta confusa `esSupervisor`/`jefe`, mensaje de error equivocado, botón muerto en cotizaciones y rol fijo `'supervisor'` en la auditoría de actualización).

### Qué NO entra aquí
- **N53, N54 y N41** (otras fallas de OP-2026-122): quedan para su propio caso si decides atenderlas.
- **Limpieza de datos viejos en producción (D1, D2, D3):** los 95 despachos pendientes viejos y el #4028 requieren decisión con administración aparte; este plan no borra ni altera datos existentes.

---

## Fase 0 — Preparación y respaldo en staging

1. Trabajar en una carpeta de trabajo dedicada (regla OP-2026-083), manteniendo `main` limpio.
2. Verificar la última migración aplicada en la base de datos de **staging** (para asignar el número siguiente exacto, `338` o `339`).
3. Guardar una copia de seguridad rápida del estado actual de staging (totales de deuda, saldos a favor, stock y funciones SQL afectadas) en `construacero-backups/`.

**Listo cuando:** existe respaldo local de staging y se conoce el número exacto de migración a crear.

---

## Fase 1 — Corregir N55 y N56 en staging (creación y aprobación de despachos)

**Archivos a tocar en staging:**
- `construacero-staging/api/handlers/despachos.js`
- Migración SQL nueva en `construacero-staging/supabase/migrations/` (+ archivo `_rollback.sql`)

**Cambios concretos:**
1. **N56 (orden correcto al aceptar la cotización):**
   - Quitar el cambio prematuro de `cotizaciones.estado = 'aceptada'` que hoy ocurre antes de validar días de crédito y saldo a favor.
   - Ejecutar todas las validaciones primero (vehículo, días de crédito, saldo a favor disponible, reglas de flete).
   - Cambiar la cotización a `aceptada` **solo después** de que tanto el despacho como sus productos se hayan guardado bien.
2. **N55 (nunca dejar un despacho sin productos):**
   - Comprobar que la lectura de los productos de la cotización (`cotizacion_items`) responda correctamente y contenga al menos 1 línea.
   - Comprobar la respuesta (`ok`) al guardar los productos en `notas_despacho_items`. Si falla, **borrar el despacho recién creado** y devolver un error claro al usuario (sin dejar la cotización marcada como aceptada).
   - **Seguro doble en la base de datos:** en `aprobar_despacho_inventario_atomico`, si un despacho no tiene ninguna línea en `notas_despacho_items`, rechazar la aprobación con un mensaje claro (`DESPACHO_SIN_PRODUCTOS`) en vez de aprobarlo sin descontar inventario. *(Nota: si el despacho sí tiene líneas pero todas son servicios o artículos externos sin inventario, sí se aprueba normalmente.)*

**Pruebas de la Fase 1:**
- Intentar crear un despacho a crédito sin días de vencimiento → debe dar error y la cotización debe seguir en `enviada` (no `aceptada`).
- Intentar crear un despacho con saldo a favor insuficiente → debe dar error y la cotización debe seguir en `enviada`.
- Simular un fallo al copiar productos → no debe quedar despacho huérfano ni cotización aceptada.
- Intentar aprobar un despacho sin filas en `notas_despacho_items` → la base debe rechazarlo.
- Crear y aprobar un despacho normal y uno de solo servicios/externos → ambos deben funcionar sin cambios.

---

## Fase 2 — Corregir N57 en staging (devolver o anular un despacho aprobado en "todo o nada")

**Problema actual:** al devolver a pendiente o anular un despacho en estado `despachada` (aprobado, aún sin entregar), el servidor ejecuta 4 pasos separados: (1) devuelve inventario, (2) borra deuda CxC ignorando errores, (3) borra comisión ignorando errores y (4) guarda motivo y limpia marcas de cobro a destino. Si se corta la conexión en medio, el despacho queda anulado pero el cliente sigue con deuda.

**Archivos a tocar en staging:**
- Migración SQL nueva en `construacero-staging/supabase/migrations/` (+ `_rollback.sql`)
- `construacero-staging/api/handlers/despachos.js`

**Cambios concretos:**
1. **Ampliar la función atómica en la base (`revertir_despacho_inventario_atomica` o nueva función unificada)** para que, en **una sola transacción "todo o nada"**, haga los 4 pasos juntos:
   - Reingresar el stock al inventario y anotar las entradas en el Kardex (tal como ya hace).
   - Borrar los movimientos de CxC ligados a ese despacho (con su respaldo automático en `cxc_movimientos_borrados` si aplica) y recalcular `clientes.deuda_total` y `clientes.saldo_a_favor` en el mismo paso.
   - Eliminar la comisión nueva (238b) si existiera, conservando las comisiones históricas (legacy).
   - Cambiar el estado del despacho a `pendiente` o `anulada`, guardar el motivo (`motivo_devolucion` o `motivo_anulacion`), resetear `flete_pagado = false` y limpiar las marcas de cobro a destino (COD).
2. **En el servidor (`despachos.js`):**
   - Llamar a esa única operación "todo o nada" para `despachada → pendiente` y `despachada → anulada`.
   - Eliminar los pasos sueltos con `/* no crítico */` que hoy se ejecutan después para esa transición.
   - Mantener intactos todos los frenos existentes (no permite devolver/anular si el flete ya se pagó, si la comisión ya se pagó, si hay abonos reales anotados o si hay préstamos devueltos/facturados).
   - Asegurar que el registro de auditoría use `await` y el rol real del operador (cumpliendo Auditoría 2.0, OP-2026-110).

**Pruebas de la Fase 2:**
- Aprobar un despacho a crédito (crea cargo CxC + baja stock) → devolverlo a pendiente → comprobar que el stock volvió, el Kardex tiene entrada, la deuda del cliente volvió a $0 y el motivo quedó guardado.
- Repetir anulando el despacho aprobado → mismo resultado.
- Probar con un despacho aprobado que tenga cobro a destino (COD) → al devolver, se limpian las marcas COD y la deuda vuelve a $0.
- Probar los frenos: intentar devolver un aprobado con flete pagado o abono registrado → debe seguir bloqueado.
- Simular un fallo interno en la transacción → comprobar que **nada** se aplica a medias (ni stock ni estado ni CxC cambian).

---

## Fase 3 — Comprobar en vivo y corregir N58 en staging (permisos pantalla vs. servidor)

### Paso 3.1 — Comprobación en pantalla en staging (antes de editar)
Probar en navegador real en staging iniciando sesión con cada rol y anotar el resultado real (con evidencia):

| Rol | Qué comprobamos en pantalla vs. servidor | Resultado esperado según auditoría del código |
|---|---|---|
| **administración** | ¿Ve botón "Reutilizar" en un despacho anulado? ¿Ve "Aprobar despacho" y "Anular" en tarjeta de cotización? | Hoy **no ve "Reutilizar"** aunque el servidor sí le deja. En cotización sí ve Aprobar/Anular. |
| **supervisor** | ¿Ve "Anular" en despachos pendientes de **otro** vendedor? ¿Ve "Reutilizar" en un despacho anulado **propio**? | En despachos ajenos **no ve "Anular"** (confirma falsa alarma #1). En los suyos anulados **no ve "Reutilizar"** aunque el servidor sí le deja. |
| **jefe** | ¿Ve "Reutilizar" en despachos anulados y "Anular" en pendientes? | Sí los ve y el servidor se lo permite (porque `esSupervisor` en pantalla era `jefe`). |
| **vendedor** | ¿Ve "Reutilizar" en su despacho anulado? ¿Ve "Aprobar despacho" en tarjeta de cotización? | Sí ve "Reutilizar" en el suyo y el servidor le deja. En cotización **no ve "Aprobar despacho"** (confirma falsa alarma #2). |
| **logística** | ¿Ve "Aprobar despacho" o "Anular" en tarjeta de cotización? | **No los ve** (confirma falsa alarma #2). |

### Paso 3.2 — Correcciones reales de N58 en staging
**Archivos a tocar en staging:**
- `construacero-staging/src/components/despachos/DespachoCard.jsx`
- `construacero-staging/src/components/cotizaciones/CotizacionCard.jsx`
- `construacero-staging/api/handlers/despachos.js`

**Cambios concretos:**
1. **Arreglar el botón "Reutilizar" por dentro (`handleReciclarDespacho` en `despachos.js`):**
   - Filtrar el despacho por la empresa del operador (`cuenta_id`) y guardar `cuenta_id: operador.cuenta_id` en la cotización nueva para que no falle ni quede invisible.
   - Copiar también los campos faltantes: `corte_usd`, `vehiculo_id` y el `origen` de cada producto (inventario / externo / préstamo).
   - Comprobar la respuesta (`ok`) al copiar los productos; si falla, borrar la cotización borrador vacía y devolver error.
2. **Alinear "Reutilizar" en `DespachoCard.jsx` con el servidor:**
   - Mostrar el botón a `administracion`, `jefe` y `desarrollador` en cualquier despacho anulado, y a `vendedor`, `vendedor_sin_comision` y `supervisor` en sus propios despachos anulados (exactamente igual que [handleReciclarDespacho](../../api/handlers/despachos.js#L1556-L1558)).
3. **Eliminar el nombre engañoso `esSupervisor`:**
   - Renombrar la variable interna `esSupervisor` a `esJefe` en `DespachoCard.jsx` y `CotizacionCard.jsx` (sin cambiar el comportamiento, solo para que el código sea honesto y no vuelva a confundir auditorías futuras).
4. **Corregir mensaje de error y rol de auditoría en `despachos.js`:**
   - Cambiar *"Solo un supervisor o administración puede revertir un despacho entregado"* por *"Solo administración o jefe puede revertir un despacho entregado"*.
   - Corregir `usuarioRol: 'supervisor'` fijo al actualizar un despacho para que grabe `operador.rol` (el rol real de quien hizo el cambio).
5. **Limpiar botón muerto en `CotizacionCard.jsx`:**
   - Quitar el bloque inalcanzable de "Marcar entregada" que estaba dentro de `esAdministracion` exigiendo ser `logistica` o `desarrollador`.

---

## Fase 4 — Batería completa de pruebas en staging

Antes de pensar en producción, todo debe pasar en verde en staging:

1. **Pruebas automáticas de código (`vitest`):**
   - Agregar pruebas nuevas para N55, N56, N57 y N58 (permisos de reutilizar, mensaje de error y rol real en auditoría).
   - Correr toda la suite + compilación (`build`), incluyendo `auditFase0Op109.test.js` y `auditoriaCoberturaOp110.test.js`.
2. **Pruebas en navegador real en staging:**
   - Verificar todos los casos de N55, N56, N57 y la matriz completa de roles de N58 (Paso 3.1) en pantalla.
3. **Probador nocturno de staging:**
   - Ejecutar el probador E2E completo de staging (y verificar 0 anomalías nuevas en Kardex).
4. **Ensayo de vuelta atrás (rollback):**
   - Probar que el archivo `_rollback.sql` de staging revierte la migración limpiamente y luego volver a aplicarla.
5. **Reporte de cierre en staging:**
   - Entregar al dueño el resumen de pruebas en staging y esperar confirmación antes de pasar a Fase 5.

---

## Fase 5 — Paso seguro a producción (solo tras aprobación del dueño)

1. **Respaldo previo en producción:** guardar en `construacero-backups/op-2026-124-prod-precheck/` la foto de totales actuales (cantidad de clientes, suma de deuda total, suma de saldo a favor, y definición actual de `aprobar_despacho_inventario_atomico` y `revertir_despacho_inventario_atomica`).
2. **Portar limpio sobre `main`:** aplicar exactamente los mismos cambios probados en staging al código de producción (`api/handlers/despachos.js`, `DespachoCard.jsx`, `CotizacionCard.jsx`) y crear la migración **`330`** en `supabase/migrations/` junto con **`330_..._rollback.sql`**.
3. **Pruebas automáticas completas sobre `main`** (`vitest` + `build`).
4. **Aplicar migración `330` en producción** (con autorización explícita) y verificar al centavo que totales de deuda, saldo a favor y stock no cambiaron.
5. **Publicar vía solicitud de cambio (PR)** aprobada por el dueño → verificar despliegue en Vercel y Worker en verde.
6. **Comprobación post-publicación:** correr el Auditor de saldos en modo solo lectura ("todo consistente") y confirmar en vivo.
7. **Actualizar `REGISTRO-FALLAS-CODIGO.md` y `REGISTRO.md`** marcando N55, N56, N57 y N58 como resueltas en producción, y corregir la nota de N58 en OP-2026-122.

---

## Impacto en probadores automáticos (regla OP-2026-105)

- **Probador nocturno en staging (`staging-e2e-nightly.yml`, 1:00 a. m.):**
  - *Impacto:* positivo; conviene añadir 1 prueba nueva para N55 (no aprobar despacho vacío) y 1 para N57 (devolver despacho aprobado limpia CxC + stock en un paso). No rompe ningún paso existente.
- **Verificador diario de ventas reales en staging (`verificador-diario-staging.yml`, 12:00 a. m.):**
  - *Impacto:* ninguno (solo afecta casos de error o reversión de despachos aprobados).
- **Auditor de saldos y comisiones en producción (`auditor-saldos-main.yml`, 2:00 a. m.):**
  - *Impacto:* ninguno en sus reglas; al contrario, N57 reduce el riesgo de que aparezcan deudas fantasma que disparen alertas.
- **Pruebas de código (`vitest`):**
  - *Impacto:* se añaden pruebas nuevas para N55, N56, N57 y N58. Se verifican `auditFase0Op109.test.js` y `auditoriaCoberturaOp110.test.js` (Auditoría 2.0).
- **Avisos programados del servidor (`wrangler.toml`):**
  - *Impacto:* ninguno.

---

## Cobertura de Auditoría 2.0 (regla OP-2026-110)

- No se crean tablas nuevas de negocio.
- No se crean acciones nuevas fuera de `auditoria_catalogo`; se corrige el registro existente `ACTUALIZAR_DESPACHO` para que guarde el rol real del operador en lugar de `'supervisor'` fijo.

---

## Decisiones que necesito de ti antes de arrancar en staging

1. **Sobre N58 ("Reutilizar" un despacho anulado):** hoy el servidor ya le permite a **administración** reutilizar cualquier despacho anulado (y a **supervisor** los suyos), pero el botón está oculto en pantalla. ¿Confirmas que **sí** quieres mostrarles ese botón para que pantalla y servidor coincidan? *(La otra opción sería bloquearlos en el servidor.)*
2. **¿Arrancamos ya las Fases 0 a 4 en staging?**
