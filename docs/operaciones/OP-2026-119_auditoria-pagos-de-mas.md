# OP-2026-119 — Auditoría de los "pagos de más" (clientes en $0 con dinero escondido) y propuesta

**Fecha:** 2026-11-30 · **Tipo:** auditoría + corrección de datos en producción (aprobada por el dueño).
**Estado:** **publicado y aplicado el 2026-11-30.** Código en la solicitud [#121](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/121) (unión `05db1ddb`); servidor y sitio desplegados en verde; migración 328 y corrección de datos aplicadas. Quedan 3 casos esperando respuesta (ver §6).
**Sigue de:** [OP-2026-038](OP-2026-038_auditoria-codigo-cxc.md) (falla G3), [OP-2026-041](OP-2026-041_casos-cxc-caso-por-caso.md) (estudio caso por caso), [OP-2026-056](OP-2026-056_repaso-y-simulacion-n4-staging.md) (guion N4), [OP-2026-059](OP-2026-059_paso-a-produccion-cxc.md) (protecciones publicadas) y OP-2026-120 (quitar del reporte los recuadros "Cuadre contable" y "Pagos de más sin deuda"; rama `feat/op-118-quitar-cuadre`, sin publicar).

## En resumen

> **Resultado (2026-11-30):** los pagos de más bajaron de **16 clientes / $4.969,71** a **3 clientes / $2.007** (Carlos Escalona, Adalberto Rojas y A_40, que esperan respuesta de caja y administración). Los 16 clientes siguen con **deuda $0** y ningún saldo a favor cambió. El Auditor de saldos ya vigila los pagos de más cada noche y dio **"todo consistente"**.

- **Ya no se están acumulando.** Las protecciones contra pagos de más están en producción desde el **24-nov-2026** (OP-2026-059). Desde ese día **no apareció ningún caso nuevo**: los 16 clientes son los mismos de la auditoría del 23-nov, y el último movimiento que suma a ese exceso es del **18-nov**.
- **Lo que falta es limpiar lo viejo:** 16 clientes con **$4.969,71** que aparecen con deuda $0 pero tienen pagos que no corresponden a ninguna deuda. Son de mayo a agosto.
- **No es dinero perdido en caja**: son registros mal clasificados, duplicados o sin explicar. El riesgo es que **se comen en silencio la próxima compra a crédito** del cliente.
- **Propuesta:** limpiar en 5 grupos (dos que puedes aprobar tú y tres que necesitan una respuesta de administración o caja) y agregar una **alarma nocturna** para que, si algún día aparece un caso nuevo, se vea al día siguiente.
- **Decisión del dueño (2026-11-30):** Decoraciones Encendo ($195) y Ferretería El Gran Adonay ($0,34) deben **terminar en $0**, no con deuda. Se hará con un **ajuste de cuenta** documentado (deuda perdonada), ver §2.1.

## 1. ¿Se siguen acumulando? No

| Revisión (producción, solo lectura) | Resultado |
|---|---|
| Abono manual mayor que la deuda | **Bloqueado.** La función de la base `cxc_registrar_abono_atomico` rechaza con "MONTO_SUPERA_SALDO" (solo redondea diferencias de menos de 2 centavos) |
| Abono repetido por doble clic o reintento | **Bloqueado** con huella única por abono (migración 302) |
| Dos operadores abonando a la vez | **Bloqueado**: un solo paso con turno por cliente (migración 303) |
| Reabrir o anular un despacho ya pagado | **Pregunta** qué hacer con los pagos: mantener, pasar a saldo a favor u otro despacho (migración 305, funciones `reabrir_despacho_con_pagos` y `anular_despacho_con_pagos`) |
| Devolución sobre un despacho pagado con abono suelto | **Ve** los abonos sueltos y avisa (migración 301). El código viejo que no los veía (`api/handlers/despachos.js` cerca de la línea 2880) ya **no se ejecuta**: la devolución termina antes por el camino protegido |
| Pagar con saldo a favor (origen de 11 casos) | Desde agosto se guarda como "consumo de saldo a favor", que no toca la deuda |
| Función vieja `registrar_abono_cxc` (sin tope) | Solo la puede usar el servidor interno; el programa ya no la llama. Conviene retirarla (ver propuesta, paso 6) |
| Casos nuevos desde el 24-nov | **0** |

**Lo único que falta del lado de "que no vuelva a pasar":** nadie vigila esto de forma automática. El Auditor de saldos de las 2:00 a. m. compara saldos guardados contra el historial, pero **no mira los pagos de más**.

## 2. Los 16 clientes, agrupados por causa

| Grupo | Clientes | Monto | Qué pasó (comprobado) | Arreglo propuesto | ¿Quién decide? |
|---|---|---|---|---|---|
| **A. Pagos con saldo a favor mal etiquetados** (falla N4) | 11: Ferrechuros 2025 $810, Jonny Espinoza $66,25, Jesús Chirinos $37,50, Ernesto Castilla $31,50, Georgina Gómez $24,38, Leidy Contreras $15,75, Héctor Jordan $9,57, El Gran Adonay $8,10, Dayimar Mercado $5,50, Manuel Veliz $3,38, Anthony Ruiz $2,10 | **$1.014,03** (13 registros, 03-jul a 06-ago) | Usaron su saldo a favor para pagar un despacho de contado. Antes de la corrección de agosto, ese uso se guardaba como "abono" (pago de deuda) y no como "consumo de saldo a favor" | **Cambiar el tipo de los 13 registros.** Guion listo y simulado (`OP-2026-040_scripts/op056_n4_correccion.sql`). Ningún saldo a favor cambia. El Gran Adonay pasaría a deber $0,34 (despacho #4807 del 18-nov) → **se cierra con un ajuste de $0,34** (§2.1) | **Tú** (es corrección de datos, sin dudas de negocio) |
| **B. Decoraciones Encendo** | 1 | **$1.949** | El 27-jul se hizo a mano un "Cruce – NO PROCEDE" de $2.144 y horas después la devolución formal de los mismos 279 sacos. El crédito se canceló **dos veces** | **Anular el "Cruce – NO PROCEDE"** de $2.144 (con motivo y copia en el archivo de movimientos anulados). Aparecería la deuda de $195 del despacho #1954 (crédito del 27-jul) → **se cierra con un ajuste de $195** (§2.1). Conserva sus $4,30 a favor | Administración confirma |
| **C. Carlos Escalona** | 1 | **$356** | Despacho #533 (18-may): $356 se anotaron como abono y luego el despacho se editó a "todo en efectivo". Se contaron dos veces | **Anular el abono de $356**, después de que caja confirme que ese día entraron $956 y no $1.312 | Caja confirma |
| **D. Abonos de mayo sin compra a crédito** | Adalberto Rojas $1.051 (4 abonos en efectivo del 13 y 14-may, dos iguales de $250); A_40 C.A. $600 (efectivo, 18-may) | **$1.651** | No tienen ninguna compra a crédito que pagar. Lo más probable es que fueran deudas del sistema anterior que nunca se cargaron | Según lo que diga administración: **(a)** era deuda vieja → cargar esa deuda y queda en $0 limpio; **(b)** el cliente pagó de verdad por adelantado → pasarlo a **saldo a favor** visible; **(c)** fue un error → anular el abono | Administración |
| **E. Pruebas** | Beatriz Landadeta | **$0,02** | Dos abonos de $0,01 con la nota "Abono de prueba temporal" (11-jun) | **Anular los dos** | Tú |
| | **16** | **$4.969,71** | | | |

Al terminar los 5 grupos, la lista de pagos de más queda en **0 clientes y $0**, y **ningún cliente cambia de deuda**: los 16 siguen en $0.

### 2.1 Ajuste para dejar en $0 a Encendo y El Gran Adonay (decisión del dueño)

- Al limpiar, aparecen dos deudas que estaban tapadas por los registros sobrantes: **$195** (Encendo, despacho #1954) y **$0,34** (El Gran Adonay, despacho #4807). Según el historial, nadie las pagó con dinero.
- Por decisión del dueño, se cierran con un **"Ajuste de cuenta"**: un movimiento que baja la deuda **sin contar como dinero cobrado**, con motivo obligatorio ("Deuda perdonada por decisión del dueño — OP-2026-119") y anotado en la auditoría. Es como tachar la deuda en la libreta con una nota al lado de quién lo autorizó.
- **Efecto en dinero:** se dejan de cobrar **$195,34**. No afecta comisiones: desde la regla 238 las comisiones no dependen de los cobros de crédito.
- **Cambio pequeño de código necesario:** hoy el reporte reconoce como "ajuste" solo las devoluciones. Una forma de pago "Ajuste de cuenta" caería en **"pagos sin forma de pago"** y encendería el aviso rojo del reporte. Hay que enseñarle al reporte (`src/utils/cxcPeriodReport.js`, `esAjusteDevolucion`) y al PDF a contarlo como ajuste, no como dinero. Se prueba en staging antes.

## 3. Propuesta (en orden)

1. **Grupo A y E ahora** (no necesitan a nadie más): primero el cambio de código del "Ajuste de cuenta" (§2.1); luego respaldo de la tabla de movimientos, guion N4, ajuste de $0,34 a El Gran Adonay y anular las 2 pruebas de Beatriz. Comprobar que la lista baja de 16 a 4 clientes, que ningún saldo a favor cambió y que todos siguen con deuda $0. Todo queda en la auditoría.
2. **Pedir a administración y caja 4 respuestas** (Encendo, Carlos Escalona, Adalberto Rojas, A_40). Se les puede entregar la tabla del grupo B, C y D tal cual.
3. **Aplicar cada respuesta** con las herramientas que ya existen en el sistema (anular con motivo, saldo a favor o cargar deuda), nunca borrando: todo queda archivado y se puede deshacer.
4. **Alarma nocturna:** agregar al Auditor de saldos de las 2:00 a. m. una revisión de "pagos de más". Si un cliente aparece con pagos que superan sus deudas, el auditor se pone en rojo y avisa. Así, si algún día se cuela un caso nuevo, se ve al día siguiente y no meses después.
5. **Opcional, más estricto:** una regla en la base de datos que **no deje guardar** ningún movimiento que deje a un cliente con pagos de más (el exceso tendría que ir a saldo a favor de forma explícita). Es la protección más fuerte, pero puede bloquear operaciones que hoy funcionan; conviene probarla primero en staging.
6. **Retirar la función vieja `registrar_abono_cxc`**, que no tiene tope y ya no se usa.

## 4. Probadores automáticos (regla OP-2026-105)

- Esta auditoría no cambió nada, así que no afecta a ningún probador.
- Los pasos 1 a 3 cambian datos de producción: el **Auditor de saldos** debe seguir en verde después (los saldos guardados se recalculan solos). Habrá que revisarlo la mañana siguiente.
- El paso 4 **modifica** el Auditor de saldos (`scripts/auditor-saldos-main.mjs`); el paso 5, si se hace, afecta las pruebas automáticas de CxC y el Probador nocturno de staging.

## 5. Cómo se hizo (detalle técnico)

- Producción (`oyfyuszgjwcepjpngclv`), solo consultas `select`:
  - `v_cxc_pagado_de_mas` unida a `clientes`: 16 clientes, $4.969,71, todos con `saldo_pendiente = 0`; `saldo_a_favor` en 0 salvo Encendo $4,30 y Manuel Veliz $0,02.
  - Movimientos de esos clientes en `cuentas_por_cobrar`: último movimiento el 18-nov (cargo de $0,34 de El Gran Adonay); 0 movimientos desde el 24-nov.
  - Registros N4 (`tipo='abono'`, `forma_pago_abono='Saldo a favor'`, descripción "Pago con Saldo a Favor…"): 13, $1.014,03, 11 clientes, igual que en OP-2026-056.
  - Funciones presentes: `cxc_registrar_abono_atomico` (con tope MONTO_SUPERA_SALDO), `cxc_saldo_favor_atomico` (tope MONTO_SUPERA_SALDO_FAVOR), `reabrir_despacho_con_pagos`, `anular_despacho_con_pagos`, `cxc_reparto_cliente`, `cxc_anular_movimiento`, `trg_archivar_cxc_borrado`. `registrar_abono_cxc` (vieja, sin tope) solo con permiso de `service_role`; no la llama el código.
- Código: `api/handlers/despachos.js`, `handleDevolucionParcialDespacho`: el camino atómico (`registrar_devolucion_parcial_cobro_idempotente` / `devolucion_con_donacion`) siempre devuelve la respuesta antes del bloque viejo.
- Nota: el [registro de fallas](REGISTRO-FALLAS-CODIGO.md) todavía marca G1–G4, I1–I3 y N1 como "solo staging", pero según OP-2026-059 están en producción desde el 24-nov. Conviene actualizarlo.

## Pendiente al momento de la propuesta (estado actual en §6)

- Tu aprobación para los pasos 1 (grupos A y E), 4, 5 y 6. (Ya decidido: Encendo y El Gran Adonay terminan en $0 con ajuste.)
- Respuestas de administración y caja para los grupos B, C y D.
- Actualizar el registro de fallas (estado de G1–G4, I1–I3, N1).

## 6. Lo que se hizo (2026-11-30)

**Decisión del dueño:** "guarda el motivo como error del sistema, arranca". Todos los movimientos quedaron con el motivo **"Error del sistema"** y la referencia OP-2026-119.

| Paso | Detalle | Resultado |
|---|---|---|
| Código | "Ajuste de cuenta" cuenta como ajuste (no dinero) en el reporte de Por cobrar (`src/utils/cxcPeriodReport.js`) y queda fuera del cierre diario a Nómina y Finanzas (`api/handlers/finanzas-sync.js`). Auditor nocturno con sección "pagos de más" (`scripts/auditor-saldos-main.mjs`) | Solicitud [#121](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/121), unión `05db1ddb`. 1.417 pruebas en verde; servidor (Cloudflare) y sitio (Vercel) desplegados en verde |
| Migración 328 | Acción `CORRECCION_DATOS_CXC` en el catálogo de auditoría | Aplicada en producción |
| Respaldo | 46 movimientos de los 16 clientes, sus saldos y la lista de pagos de más | `construacero-backups/OP-2026-119/respaldo-antes-correccion.json` (no se sube a GitHub) |
| Ensayo | El guion completo corrido en producción con vuelta atrás forzada | "16 → 3 clientes, todos en deuda $0 y saldo a favor igual"; se comprobó que no quedó nada guardado |
| Grupo A | 13 registros "Pago con Saldo a Favor" pasan de abono a consumo de saldo a favor | Hecho (13 filas en la auditoría) |
| Grupo B | Anulado el "Cruce – NO PROCEDE" de $2.144 de Decoraciones Encendo | Hecho con la herramienta del sistema: copia en el archivo de movimientos anulados + auditoría |
| Grupo E | Anulados los 2 abonos de prueba de $0,01 de Beatriz Landadeta | Hecho (igual que B) |
| Ajustes | "Ajuste de cuenta" de **$195** (Encendo, despacho #1954) y **$0,34** (El Gran Adonay, despacho #4807) | Hecho; deuda en $0. Se dejaron de cobrar **$195,34** |
| Verificación | Lista de pagos de más, saldos de los 16 clientes y Auditor de saldos contra producción | 3 clientes / $2.007; los 16 en deuda $0, saldos a favor iguales (Encendo $4,30, Manuel Veliz $0,02); auditor: saldos 0 divergentes, pagos de más 0 nuevos, **"todo consistente"** |

Guion aplicado: [`OP-2026-119_scripts/correccion_pagos_de_mas.sql`](OP-2026-119_scripts/correccion_pagos_de_mas.sql).

**Cómo deshacerlo si hiciera falta:** los 3 movimientos anulados están completos en `cxc_movimientos_borrados` (y en el respaldo); los 13 registros del grupo A tienen su copia en la auditoría (`CORRECCION_DATOS_CXC`, grupo A); los 2 ajustes se identifican por la forma de pago "Ajuste de cuenta" y la referencia OP-2026-119.

### Pendiente

- **Carlos Escalona ($356):** caja debe confirmar si el 18-may entraron $956 o $1.312.
- **Adalberto Rojas ($1.051) y A_40 ($600):** administración debe decir si eran deudas del sistema anterior, pagos adelantados o un error.
- Mientras no cambien de monto, el Auditor los informa aparte y **no** se pone en rojo. Cuando se resuelvan, hay que quitarlos de la lista `PAGADO_DE_MAS_PENDIENTES` del auditor.
- **No se revisó en pantalla** el reporte de producción después de la corrección (no hay acceso de prueba a producción); la regla del "Ajuste de cuenta" está cubierta por pruebas automáticas.
- El [registro de fallas](REGISTRO-FALLAS-CODIGO.md) sigue marcando como "solo staging" fallas que ya están en producción desde el 24-nov (G1, G2, G4, I1–I3, N1); en este caso solo se actualizaron G3 y N4.

### Probadores automáticos (regla OP-2026-105)

- **Auditor de saldos y comisiones (2:00 a. m.):** **cambió**: ahora también falla si aparece un cliente nuevo con pagos de más. Corrido contra producción tras la corrección: "todo consistente".
- **Verificador diario y Probador nocturno de staging:** no se ven afectados (no usan "Ajuste de cuenta" ni la lista de pagos de más).
- **Pruebas automáticas:** 2 pruebas nuevas (reporte con "Ajuste de cuenta" y exclusión en el cierre a Finanzas + alarma del auditor).
