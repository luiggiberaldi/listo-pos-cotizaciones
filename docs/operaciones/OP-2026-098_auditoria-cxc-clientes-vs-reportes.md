# OP-2026-098 — Auditoría de Cuentas por Cobrar cliente por cliente: por qué los reportes muestran montos distintos y 37 alertas frente a Clientes

**Fecha:** 2026-11-26 · **Estado:** Auditoría terminada (solo lectura). **No se cambió ningún dato ni código en producción.** · **Pendiente:** decidir si se hacen ajustes visuales para evitar confusión entre pantallas (sección "Qué se propone").

## En resumen

- **Las cuentas están 100 % cuadradas.** Se revisaron uno por uno los **188 clientes con historial** y los **1.071 movimientos** en producción. Los **20 deudores activos** cuadran **al centavo** (`$0,00` de diferencia) entre la ficha del cliente, el libro de movimientos y el Reporte de Crédito. No hay clientes desactivados con deuda, saldos negativos ni cargos en despachos anulados.
- **¿Por qué en "Clientes" ves menos de 20 clientes con deuda (19) y el monto difiere del reporte?** Porque la pantalla **Clientes** oculta automáticamente al **Personal** (empleados de la empresa, que viven en la pestaña **Personal**), mientras que **Reportes → Crédito** y el **Inicio** suman **Clientes + Personal juntos**:
  - **Clientes → Con deuda:** **19 clientes** = **$79.220,03**
  - **Personal → Con deuda:** **1 persona** (**ALEJANDRA HIDALGO**, `#821937`) = **$512,00**
  - **Reportes → Crédito (CxC al cierre):** **20 deudores** = **$79.732,03** (`$79.220,03 + $512,00`).
  *(Además, si entras a Clientes con perfil Jefe o Supervisor, el interruptor superior arranca en **"Mis datos"**; si no lo cambias a **"Todos"**, solo ves tus propios clientes).*
- **¿Por qué el reporte muestra 37 alertas si hay menos de 20 clientes con deuda?** Porque **cada alerta no es un cliente, sino una nota (despacho a crédito) vencida o por vencer en los próximos 3 días**. Un mismo cliente puede tener varias notas vencidas a la vez. Hoy hay **51 notas abiertas** entre los 20 deudores: **37** están vencidas o vencen en 2 días (**35 vencidas + 2 por vencer**, repartidas en solo **15 deudores** y sumando **$44.669,18**). Solo **Marcos Villega** genera **9 alertas** por sí solo.
- **¿Por qué cada reporte/pantalla muestra un monto distinto?** Porque cada pantalla mide una "tajada" distinta de la misma deuda (ver tabla comparativa abajo): la deuda total (**$79.732,03**), solo clientes sin personal (**$79.220,03**), solo notas en alerta a 3 días (**$44.669,18**), notas vencidas/por vencer a 7 días en el Inicio de Administración (**$44.187,20** y **$2.222,55**), o solo los créditos **nuevos del período** en el PDF de Ventas (**$7.657,38** hoy / **$13.379,93** en noviembre).
- **Hallazgo importante para cobranza:** hay **6 notas pendientes sin fecha de vencimiento** que suman **$22.172,84** —entre ellas **$21.997,00 de INVERSIONES SOLIDERE desde mayo** (`DES-00624` y `DES-00625`). Como no tienen fecha de vencimiento, **no aparecen nunca en Alertas ni en "Deudas vencidas" del Inicio**, aunque sí están sumadas en la deuda total.

---

## 1. Mapa de pantallas: por qué cada lugar muestra una cifra distinta hoy (26-nov-2026)

| Pantalla / Reporte | Cantidad mostrada | Monto USD | Qué está contando exactamente | Por qué difiere de "Clientes" |
|---|---:|---:|---|---|
| **Clientes → filtro "Con deuda"** (en "Todos") | **19 clientes** | **$79.220,03** | Solo clientes activos normales (`natural` y `juridico`) con deuda. | Excluye a Personal (`ALEJANDRA HIDALGO`, $512,00). |
| **Personal → filtro "Con deuda"** | **1 persona** | **$512,00** | Solo empleados (`tipo_cliente = personal`) con deuda. | Vive en pestaña separada. |
| **Reportes → Crédito → CxC al cierre** (Hoy / Este mes) | **20 clientes** | **$79.732,03** | Todos los deudores activos (**19 clientes + 1 personal**). Antigüedad también suma exacto **$79.732,03**. | Incluye a Personal (+$512,00). |
| **Reportes → Crédito → Alertas** | **37 alertas** (35 vencidas, 2 por vencer ≤ 3 días) | **$44.669,18** *(en 15 deudores)* | **Notas individuales** con fecha de vencimiento vencida o en ≤ 3 días. | Cuenta **notas**, no clientes; deja fuera 8 notas vigentes ($12.890,01) y 6 sin fecha ($22.172,84). |
| **Inicio (perfil Jefe)** → Cuentas por cobrar | **20 clientes** | **$79.732,03** | Misma suma que Reportes → Crédito (Clientes + Personal). | Incluye a Personal (+$512,00). |
| **Inicio (perfil Administración)** → Vencidas / Por vencer | **35 vencidas** / **3 por vencer** (≤ 7 días) | **$44.187,20** / **$2.222,55** | Notas vencidas + notas que vencen en **7 días** (en vez de 3 días como Alertas). | Ventana de 7 días (entra `DES-04934` de TecnoHierro $1.740,57) y deja fuera las 6 notas sin fecha. |
| **Reportes → Ventas (PDF)** → bloque CxC ("Hoy") | **3 clientes** | **$7.657,38** | Solo saldo pendiente de **créditos creados hoy** (26-nov). | No muestra deudas anteriores (p. ej. Richard Mora sale con $92 y no con $12.146,72). |
| **Reportes → Ventas (PDF)** → bloque CxC ("Este mes") | **9 clientes** | **$13.379,93** | Solo saldo pendiente de **créditos creados en noviembre**. | No muestra deuda vieja (p. ej. Solidere sale con $214 y no con $34.188,00). Además usa fecha mundial (UTC). |
| **Reportes → Crédito → Mes pasado (Octubre)** | **30 clientes** / **43 alertas** | **$94.845,15** | Foto histórica de cómo estaba la cartera al **31-oct-2026**. | Es deuda pasada, no la de hoy. |

> **Nota sobre Saldo a favor:** hoy hay **26 personas activas** con saldo a favor por **$675,41** (25 clientes = $674,15 + 1 personal: Alejandra Hidalgo = $1,26). El Reporte de Crédito incluye los 26 (**$675,41**), mientras que Clientes solo muestra 25 (**$674,15**).

---

## 2. Auditoría cliente por cliente (los 20 deudores actuales)

Todos los montos fueron verificados directamente contra el libro de movimientos (`cuentas_por_cobrar`) y contra la columna guardada en cada ficha (`saldo_pendiente`). **Diferencia en los 20 casos: $0,00.**

| # | Cliente / Código | Tipo | Vendedor | Saldo Ficha | Saldo Reporte | Notas pend. | Alertas (≤ 3d) | Monto en Alertas | Notas fuera de Alerta (motivo) |
|---:|---|---|---|---:|---:|---:|---:|---:|---|
| 1 | **INVERSIONES SOLIDERE C,A** `#219442` | Jurídico | EMPRESA | $34.188,00 | $34.188,00 | 7 | **4** | $11.977,00 | 2 sin fecha ($21.997,00: mayo) · 1 vigente ($214,00: 5-dic) |
| 2 | **RICHARD MORA** `#889387` | Natural | EMPRESA | $12.146,72 | $12.146,72 | 5 | **4** | $12.054,72 | 1 vigente ($92,00: 26-dic) |
| 3 | **Soluciones Agroval C.A** `#944906` | Natural | EMPRESA | $7.550,00 | $7.550,00 | 1 | **0** | $0,00 | 1 vigente ($7.550,00: 4-dic) |
| 4 | **Juan Carlos Medrano** `#311301` | Natural | Wendy Lozano TP | $5.851,75 | $5.851,75 | 2 | **2** | $5.851,75 | — (todas vencidas) |
| 5 | **Otilio Diaz** `#830206` | Natural | Wendy Lozano TP | $5.517,10 | $5.517,10 | 5 | **4** | $5.515,60 | 1 sin fecha ($1,50: ago) |
| 6 | **Marcos Villega** `#910654` | Natural | EMPRESA | $3.738,78 | $3.738,78 | 10 | **9** | $3.615,82 | 1 sin fecha ($122,96: sep) |
| 7 | **DISTRIBUIDORA N .E., C.A.** `#786623` | Jurídico | EMPRESA | $2.800,00 | $2.800,00 | 1 | **0** | $0,00 | 1 vigente ($2.800,00: 24-dic) |
| 8 | **TecnoHierro Vp C.a** `#937762` | Natural | EMPRESA | $2.174,97 | $2.174,97 | 2 | **1** | $434,40 | 1 vigente ($1.740,57: 2-dic; sí sale en Inicio Admin a 7d) |
| 9 | **INVERSIONES ARCADIAZCA C,A** `#566021` | Natural | EMPRESA | $1.453,00 | $1.453,00 | 2 | **2** | $1.453,00 | — (todas vencidas) |
| 10 | **DEHIERRO JLSB** `#387665` | Natural | EMPRESA | $774,40 | $774,40 | 1 | **1** | $774,40 | — (vencida) |
| 11 | **REYKAR A.S.E , C.A** `#475109` | Jurídico | Wendy Lozano TP | $748,46 | $748,46 | 1 | **1** | $748,46 | — (vencida) |
| 12 | **Randy Patty** `#506944` | Natural | EMPRESA | $625,00 | $625,00 | 2 | **2** | $625,00 | — (todas vencidas) |
| 13 | **ALEJANDRA HIDALGO** `#821937` | **Personal** *(no sale en Clientes)* | EMPRESA | $512,00 | $512,00 | 4 | **2** | $231,20 | 2 vigentes ($280,80: 10-dic y 24-dic). Tiene $1,26 a favor. |
| 14 | **Nelson Ortiz** `#164875` | Natural | EMPRESA | $498,30 | $498,30 | 1 | **1** | $498,30 | — (vencida) |
| 15 | **Angel Pineda** `#311543` | Natural | Edgar Ramírez | $481,98 | $481,98 | 2 | **2** | $481,98 | — (2 por vencer el 28-nov, en 2 días) |
| 16 | **Asociación Civil Génesis De Esperanza** `#177278` | Jurídico | Edgar Ramírez | $356,00 | $356,00 | 1 | **1** | $356,00 | — (vencida) |
| 17 | **Lerwis Pinto** `#584211` | Natural | EMPRESA | $212,64 | $212,64 | 1 | **0** | $0,00 | 1 vigente ($212,64: 12-ene-2027) |
| 18 | **Jose Ortega** `#508100` | Natural | EMPRESA | $51,55 | $51,55 | 1 | **1** | $51,55 | — (vencida) |
| 19 | **Jesus Enrique Chirino** `#543916` | Natural | Wendy Lozano TP | $36,00 | $36,00 | 1 | **0** | $0,00 | 1 COD sin fecha ($36,00: 18-nov) |
| 20 | **Jair Salas** `#208124` | Natural | Edgar Ramírez | $15,38 | $15,38 | 1 | **0** | $0,00 | 1 COD sin fecha ($15,38: 26-nov) |
| | **TOTAL GENERAL (Reporte Crédito)** | **19 Clientes + 1 Personal** | | **$79.732,03** | **$79.732,03** | **51** | **37** | **$44.669,18** | **14 notas = $35.062,85** |
| | *Solo Zona de Clientes (sin Personal)* | *19 Clientes* | | *$79.220,03* | *$79.220,03* | *47* | *35* | *$44.437,98* | *12 notas = $34.782,05* |

### Distribución por vendedor (útil si en Clientes está puesto el filtro "Mis datos")

- **EMPRESA:** 12 clientes + 1 personal = **$66.725,36**
- **Wendy Lozano TP:** 4 clientes = **$12.153,31**
- **Edgar Ramírez:** 3 clientes = **$853,36**

---

## 3. Desglose exacto de las 51 notas pendientes (37 en Alertas + 14 fuera de Alertas)

### A. Las 37 alertas de hoy (26-nov-2026) — $44.669,18 en 15 deudores
- **35 notas ya vencidas ($44.187,20):**
  - **Marcos Villega (9):** `DES-02666` ($67,25 · 78d), `DES-02675` ($152,64 · 85d), `DES-02825` ($925,28 · 71d), `DES-02923` ($139,00 · 76d), `DES-03049` ($225,50 · 63d), `DES-03346` ($1.516,06 · 58d), `DES-03379` ($112,50 · 57d), `DES-03624` ($27,59 · 40d), `DES-04712` ($450,00 · 6d).
  - **INVERSIONES SOLIDERE C,A (4):** `DES-00866` ($950,00 · 146d), `DES-02044` ($232,00 · 98d), `DES-03051` ($895,00 · 70d), `DES-02790` ($9.900,00 · 48d).
  - **RICHARD MORA (4):** `DES-02388` ($601,22 · 97d), `DES-02715` ($6.536,00 · 77d), `DES-03080` ($3.840,00 · 62d), `DES-03085` ($1.077,50 · 62d).
  - **Otilio Diaz (4):** `DES-01168` ($5.218,50 · 105d), `DES-02447` ($222,60 · 71d), `DES-02747` ($44,50 · 75d), `DES-02755` ($30,00 · 75d).
  - **Juan Carlos Medrano (2):** `DES-01703` ($2.753,65 · 113d), `DES-01976` ($3.098,10 · 100d).
  - **Randy Patty (2):** `DES-02076` ($517,00 · 104d), `DES-03898` ($108,00 · 27d).
  - **INVERSIONES ARCADIAZCA C,A (2):** `DES-04080` ($220,40 · 22d), `DES-04174` ($1.232,60 · 27d).
  - **ALEJANDRA HIDALGO — Personal (2):** `DES-01601` ($198,55 · 38d), `DES-02620` ($32,65 · 64d).
  - **6 clientes con 1 nota vencida cada uno:** `DEHIERRO JLSB` (`DES-02546`, $774,40 · 90d), `REYKAR A.S.E` (`DES-03576`, $748,46 · 32d), `Nelson Ortiz` (`DES-03283`, $498,30 · 61d), `TecnoHierro Vp` (`DES-04100`, $434,40 · 29d), `Asoc. Civil Génesis De Esperanza` (`DES-04203`, $356,00 · 27d), `Jose Ortega` (`DES-01988`, $51,55 · 76d).
- **2 notas por vencer en 2 días — vencen el 28-nov-2026 ($481,98):**
  - **Angel Pineda (2):** `DES-04841` ($32,38) y `DES-04844` ($449,60).

### B. Las 6 notas pendientes SIN fecha de vencimiento ($22.172,84) — invisibles en Alertas
| Cliente | Despacho | Fecha | Tipo | Pendiente USD | Comentario |
|---|---|---|---|---:|---|
| **INVERSIONES SOLIDERE C,A** | `DES-00624` | 2026-05-22 | CxC | $21.600,00 | Lleva más de 6 meses sin fecha límite: nunca dispara alerta |
| **INVERSIONES SOLIDERE C,A** | `DES-00625` | 2026-05-22 | CxC | $397,00 | Lleva más de 6 meses sin fecha límite: nunca dispara alerta |
| **Marcos Villega** | `DES-03346` | 2026-09-22 | CxC | $122,96 | Segundo cargo sobre el mismo despacho, sin fecha de vencimiento |
| **Otilio Diaz** | `DES-02724` | 2026-08-27 | CxC | $1,50 | Cargo viejo sin fecha |
| **Jesus Enrique Chirino** | `DES-04808` | 2026-11-18 | COD | $36,00 | Cobro a destino (los COD no llevan fecha de vencimiento) |
| **Jair Salas** | `DES-05017` | 2026-11-26 | COD | $15,38 | Cobro a destino de hoy |

### C. Las 8 notas vigentes (vencen después del 29-nov-2026) — $12.890,01
- `Soluciones Agroval C.A` (`DES-05002`, $7.550,00 · vence 4-dic), `DISTRIBUIDORA N .E., C.A.` (`DES-04905`, $2.800,00 · vence 24-dic), `TecnoHierro Vp C.a` (`DES-04934`, $1.740,57 · vence 2-dic), `ALEJANDRA HIDALGO` (`DES-02285` $254,10 · 10-dic y `DES-02710` $26,70 · 24-dic), `INVERSIONES SOLIDERE C,A` (`DES-04838`, $214,00 · 5-dic), `Lerwis Pinto` (`DES-03927`, $212,64 · 12-ene-2027), `RICHARD MORA` (`DES-05014`, $92,00 · 26-dic).

---

## 4. Recordatorio de "Pagos de más sin deuda" (sin cambios desde OP-2026-041 / OP-2026-062)

Hay **16 clientes** activos que hoy salen con deuda **$0,00** tanto en Clientes como en Reportes, pero cuyo historial tiene más abonos que cargos por un total de **$4.969,71** (Decoraciones Encendo $1.949,00; ADALBERTO ROJAS $1.051,00; Ferrechuros 2025 $810,00; A_40 $600,00; CARLOS ESCALONA $356,00; y 11 clientes menores entre $0,02 y $66,25). Como se documentó en `OP-2026-062` (falla N25), el recuadro amarillo de "Pagos de más sin deuda" en Reportes → Crédito todavía no se alimenta desde `useReportePeriodoCxC`.

---

## 5. Verificación realizada

- **Lectura directa en producción (solo `SELECT`):**
  - Verificadas las cuentas (`cuenta_id`): la cuenta principal tiene 1.308 clientes (20 activos con deuda = $79.732,03); la otra cuenta tiene 2 clientes con deuda $0.
  - Ejecutadas exactamente las mismas fórmulas de la app (`src/utils/cxcPeriodReport.js`, `src/utils/cxcReparto.js` y `src/utils/cobranza.js`) sobre los datos reales de producción.
  - Verificados 0 saldos negativos, 0 movimientos huérfanos, 0 clientes inactivos con deuda, 0 cargos sobre despachos anulados y 0 diferencias entre `clientes.saldo_pendiente` y el libro de movimientos.

---

## 6. Qué se propone (pendiente de decisión del dueño)

Nada de lo siguiente se ha cambiado todavía. Si quieres que todas las pantallas hablen el mismo idioma sin confusión, se puede hacer en un caso aparte:

1. **Aclarar etiquetas en Reportes → Crédito:**
   - En el aviso naranja, cambiar `"37 alertas de vencimiento · 35 vencidas"` a algo explícito como **"37 notas en alerta (de 15 clientes) · 35 vencidas · $44.669,18"** para que se vea de inmediato que son **notas**, no clientes.
   - Etiquetar claramente a los empleados con una insignia **"Personal"** dentro de la tabla de Reportes → Crédito (o separar el subtotal `19 clientes ($79.220,03) + 1 personal ($512,00)`).
2. **Dar visibilidad a las notas viejas sin fecha de vencimiento:** ponerles fecha de vencimiento (previa confirmación con administración) a las 4 notas de crédito antiguas sin fecha (`DES-00624` $21.600 y `DES-00625` $397 de Solidere, `DES-03346` $122,96 de Marcos Villega y `DES-02724` $1,50 de Otilio Diaz), o avisarlas en un bloque aparte de "Sin fecha de vencimiento".
3. **Corregir el bloque de CxC del PDF de Ventas (`useResumenCxC`):** cambiar su título para que diga explícitamente **"Créditos otorgados en este período"** (y usar hora de Venezuela en vez de UTC), o alimentarlo con el reporte real de CxC para que no contradiga la deuda total del cliente.
4. **Activar el recuadro de "Pagos de más sin deuda"** en Reportes → Crédito (falla N25 de `OP-2026-062`).
