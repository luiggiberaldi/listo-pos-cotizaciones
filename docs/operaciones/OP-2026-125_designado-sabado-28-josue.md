# OP-2026-125 — Sábado 28-nov-2026: designación de Josué Marciales y recálculo de 6 despachos

**Fecha:** 2026-12-01 · **Estado:** **ejecutado y verificado en producción** (2026-12-01); sin cambios de código

## En resumen

- El sábado **28 de noviembre de 2026**, **Josué Marciales** era el vendedor designado del día, pero no quedó registrado en el calendario de sábados.
- Como hoy (martes 1 de diciembre) la pantalla del calendario bloquea por seguridad la edición de sábados pasados, y **ninguna comisión del 28-nov había sido pagada**, el dueño autorizó aplicar la corrección directamente en producción.
- En un solo bloque seguro con doble verificación automática se registró a **Josué Marciales** como designado del `2026-11-28`, se dejó constancia en la Auditoría oficial y se **recalcularon los 6 despachos afectados** (#5050, #5051, #5057, #5058, #5063 y #5065) con la herramienta del sistema (`recalcularcomisiondespacho_238b`).
- Se guardaron respaldos completos del **antes** y el **después** solo en la computadora del dueño (`construacero-backups/`). Ninguna comisión pagada fue tocada.

## Qué se revisó antes de cambiar nada (solo lectura)

- **Designación del 28-nov:** no existía fila en `comision_designacion_diaria` para `2026-11-28`. *(Los próximos sábados de diciembre —5 dic Edgar Ramírez y 12 dic Eiker Montaner— ya estaban programados.)*
- **Ventas del 28-nov:** **13 despachos** (#5050 al #5067) y 5 cotizaciones sin despacho (#5052, #5056, #5060, #5062, #5066, todas en estado "enviada").
- **Pagos de comisión:** **0 comisiones pagadas** (`estado = 'generada'`, `montopagado = 0.00`, 0 liberaciones).
- **Despachos que no requerían cambio (7):**
  - **4 clientes propios de Josué Marciales** (#5054 \$0,00, #5055 \$0,61, #5061 \$0,41, #5067 \$3,60): suman \$4,62; al ser dueño del cliente y designado del día, mantiene su 2 % normal.
  - **3 despachos anulados** (#5053, #5059, #5064): sin comisión.

## Recálculo autorizado y ejecutado (2026-12-01)

Con autorización expresa del dueño ("por favor aplicar el arreglo en producción con los 6 despachos de la tabla"), se ejecutó una transacción atómica en producción con dos guardas automáticas (verificando que no existiera otro designado para el `2026-11-28` y que ninguna comisión de los 6 despachos estuviera pagada):

1. **Designación guardada:** `comision_designacion_diaria` (`id: 2e22a5fe-1c9c-473b-bbe9-7b41cea6c0bc`) para `2026-11-28` → **Josué Marciales** (registrada a nombre del jefe `enzo patti`).
2. **Auditoría registrada:** fila en `auditoria` (`categoria = COMISIONES`, `accion = DESIGNAR_VENDEDOR_DIA`) anotando el caso `OP-2026-125` y los 6 despachos recalculados.
3. **Recálculo ejecutado:** `recalcularcomisiondespacho_238b` sobre los 6 despachos afectados. Todos respondieron correctamente con `split_cliente_ajeno = true`.

### Resultado verificado por despacho

| Despacho | Quién vendió | Dueño del cliente | Antes (2 %) | Después (verificado) |
|---|---|---|---|---|
| **5050** | Edgar Ramírez | Edgar Ramírez | Edgar \$8,40 | Edgar \$6,30 + Josué \$2,10 |
| **5051** | Josué Marciales | Edgar Ramírez | Edgar \$1,91 | Edgar \$1,43 + Josué \$0,48 |
| **5057** | Josué Marciales | Edgar Ramírez | Edgar \$0,40 | Edgar \$0,30 + Josué \$0,10 |
| **5058** | Edgar Ramírez | Edgar Ramírez | Edgar \$5,67 | Edgar \$4,26 + Josué \$1,42 |
| **5063** *(1)* | Josué Marciales | Wendy Lozano TP | Wendy \$2,00 | Wendy \$1,50 + Josué \$0,50 |
| **5065** | Josué Marciales | Wendy Lozano TP | Wendy \$2,45 | Wendy \$1,83 + Josué \$0,61 |

*(1) El despacho #5063 fue de \$103,40 (\$100 en efectivo + \$3,40 en cuenta por cobrar); la comisión aplica solo sobre los \$100 pagados.*

Despachos con comisión que quedaron intactos: **#5054** (Josué \$0,00), **#5055** (Josué \$0,61), **#5061** (Josué \$0,41), **#5067** (Josué \$3,60).

### Totales verificados del día por vendedor

| Vendedor | Antes | Después | Diferencia |
|---|---:|---:|---:|
| **Josué Marciales** | \$4,62 | \$9,83 | +\$5,21 |
| **Edgar Ramírez** | \$16,38 | \$12,29 | -\$4,09 |
| **Wendy Lozano TP** | \$4,45 | \$3,33 | -\$1,12 |
| **Total del día** | **\$25,45** | **\$25,45** | **\$0,00** |

*(El +\$0,01 de redondeo en #5058 se compensa exactamente con el -\$0,01 de redondeo en #5065.)*

## Impacto en probadores e inspectores automáticos (OP-2026-105)

- **Auditor de saldos y comisiones en producción (2:00 a. m.):** sin impacto negativo; al quedar guardada la designación del `2026-11-28` junto con las filas recalculadas, el auditor nocturno verá los montos 100 % consistentes.
- **Verificador diario y Probador nocturno en staging:** sin cambios (no se modificó código ni reglas de negocio).

## Respaldos locales (no se suben a git)

- Foto de antes (10 filas): `construacero-backups/op-2026-125-sabado-28/comisiones_antes.json`
- Foto de después (16 filas): `construacero-backups/op-2026-125-sabado-28/comisiones_despues.json`

Con la foto de antes se puede volver atrás exactamente si hiciera falta.
