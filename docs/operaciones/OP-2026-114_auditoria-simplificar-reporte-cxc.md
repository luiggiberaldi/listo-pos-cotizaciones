# OP-2026-114 — Auditoría de la pestaña Reportes → Crédito (CxC) y propuesta para simplificarla

**Fecha:** 2026-11-28 · **Tipo:** auditoría de pantalla (solo lectura, sin cambios en el sistema) · **Estado:** [plan](../plans/OP-2026-114_plan-simplificar-reporte-cxc.md) en marcha: Fase 0 (arneses) terminada, sin cambios visibles todavía

## En resumen

- La pestaña muestra **demasiadas cifras parecidas**: 6 tarjetas, 4 barras de antigüedad, un "cuadre" con palabras técnicas, 5 sub-pestañas y 8 botones de fecha. Para responder "¿cuánto me deben y quién?" hay que leer casi todo.
- Hay **etiquetas que se contradicen**: un cliente puede salir "Al día" y "Vencido" al mismo tiempo, y las alertas hablan de "notas" mientras la antigüedad habla de "cargos".
- **Propuesta:** dejar la pantalla en **3 números grandes** (Te deben · Vencido · Cobrado), **una sola lista de clientes** ordenada por urgencia con un único semáforo y **un solo botón de PDF**. Lo contable (saldo inicial, cargos, cruces, cuadre) pasa a un apartado plegable que solo se abre si se necesita. Los proveedores se mudan a su propio lugar.

Analogía: hoy la pantalla es el libro contable completo abierto sobre la mesa; la propuesta es la libreta del cobrador: cuánto falta, quién debe y qué ya se cobró.

## Cómo se hizo la auditoría

Se leyó el código de la pestaña (`src/views/ReportesView.jsx`, función `TabCredito`) y el cálculo del reporte (`src/utils/cxcPeriodReport.js`), comparándolo con la captura de producción del 28-nov-2026 (período 01–28 nov). No se cambió nada en el sistema.

## Qué hay hoy (inventario)

| Zona | Qué muestra | Comentario |
|---|---|---|
| Selector de período | 8 botones: Hoy, Ayer, Esta semana, Sábado, Corte viernes–jueves, Este mes, Mes pasado, Personalizado | "Sábado" y "Corte viernes–jueves" son de comisiones; aquí confunden |
| Barra fija | "Reporte CxC" + fecha (repetida) + selector Resumen/Detallado + Imprimir + Descargar | La fecha aparece **3 veces** en pantalla |
| Sub-pestañas | Resumen · Alertas · Clientes · Movimientos · Proveedores | Alertas y Clientes son casi la misma lista; Proveedores no es "crédito a clientes" |
| Aviso naranja | "37 notas en alerta (de 15 clientes) · 35 vencidas · $44,289.18" | Útil, pero mezcla "por vencer" con "vencidas" |
| 6 tarjetas | Saldo inicial, Cargos, Abonos aplicados, Cobros en dinero, CxC al cierre, Saldo a favor actual | Ver hallazgos 1 a 3 |
| Antigüedad de deuda | 4 barras (0–30, 31–60, 61–90, 90+) con "Total" | El total repite la tarjeta "CxC al cierre" |
| Cuadre de movimientos | Fórmula neto inicial + cargos − abonos = neto al cierre, con avisos de "ledger" | Jerga contable/técnica |
| Tabla de clientes | 9 columnas: Cliente, Vendedor, Riesgo, Antigüedad, Días restantes, Saldo inicial, Cargos, Abonos, Saldo al cierre | Demasiadas columnas; Riesgo y Antigüedad dicen lo mismo |

## Hallazgos

0. **El filtro de fábrica es "Este mes" y parece recortar las deudas, pero no lo hace.** La cifra "CxC al cierre" ya incluye todas las deudas vivas a la fecha de corte, aunque sean de meses atrás (el 53 % tiene más de 90 días). Lo único que el rango recorta son los cobros, cargos y movimientos. El usuario lo lee como "solo deudas de este mes". Por eso se propone P0.

1. **Seis tarjetas para una sola pregunta.** "Abonos aplicados" ($73,425) y "Cobros en dinero" ($68,987) son casi iguales y la diferencia (cruces, saldo a favor, devoluciones) solo la entiende contabilidad.
2. **Las tarjetas no suman a simple vista.** Saldo inicial $94,845.15 + cargos $60,321.44 − abonos $73,425.73 = $81,740.86, pero "CxC al cierre" dice $81,740.52. La cuenta exacta usa el saldo **neto** (descontando saldos a favor), que solo aparece en letra pequeña. No es un error de dinero (**verificado en producción el 28-nov**): son $8,10 de saldo a favor al inicio menos $7,76 pagados de más al cierre = $0,34. Igual genera desconfianza.
3. **"Saldo a favor actual" no es del período.** Todas las tarjetas son al corte del rango elegido, menos esa, que es "de hoy". Mezclar fechas confunde.
4. **Semáforo contradictorio.** La columna "Riesgo" (Al día / Moderado / Alto / Crítico) se calcula por la **edad de la nota**, no por si venció. Una nota de 20 días con plazo de 7 sale "Al día" en Riesgo y "Vencido (13d)" en Días restantes.
5. **Nombre engañoso en el cálculo.** El dato que alimenta "Antigüedad" se llama internamente `diasSinPago`, pero en realidad son los días de la nota más vieja, no los días sin pagar. Puede inducir errores en cambios futuros.
6. **Alertas y Clientes duplican información.** Las alertas son las notas vencidas o que vencen en ≤ 3 días; esas mismas deudas están en Clientes. Son dos lugares para lo mismo.
7. **Palabras distintas para lo mismo:** "notas" (alertas) vs "cargos" (antigüedad, tabla) vs "crédito generado". Y jerga: "CxC", "ledger", "cruces", "COD", "neto".
8. **Proveedores (lo que *tú* debes) está dentro de "Crédito" (lo que *te* deben).** Son temas opuestos en la misma pestaña.
9. **Exportar en 3 controles** (selector + Imprimir + Descargar).
10. **"Pagos de más sin deuda"** está escondido dentro de la sub-pestaña Clientes; casi nadie lo verá.
11. **Restos en el código:** un bloque antiguo de ~65 líneas comentado (tabla de movimientos vieja) y una cifra calculada que no se usa (`balanceNeto`). No afectan al usuario, pero ensucian.

## Propuesta: pantalla "Por cobrar" en 3 zonas

```
┌ Por cobrar ─────────────────────────── Período: [Este mes ▾]  [PDF ▾] ┐
│                                                                        │
│  TE DEBEN            VENCIDO               COBRADO EN EL PERÍODO       │
│  $81,740.52          $44,289.18            $68,987.28                  │
│  19 clientes         15 clientes           en dinero                   │
│  ▓▓▓▓▓▓░░░░░ (barra de antigüedad en una sola línea)                    │
│                                                                        │
│  [Buscar cliente…]   (•) Todos  ( ) Solo vencidos  ( ) Por vendedor     │
│  ─────────────────────────────────────────────────────────────────     │
│  🔴 FERRETERÍA X     Juan     $12,300   Vencido hace 40 días      ›     │
│  🟠 CONSTRUC. Y      Ana      $ 3,100   Vence en 2 días           ›     │
│  🟢 HIERROS Z        Juan     $ 1,800   Vence en 25 días          ›     │
│  …  (al tocar un cliente se abren sus notas y pagos del período)       │
│                                                                        │
│  ▸ Cuadre contable (saldo inicial, cargos, abonos, cruces)  ✓ Cuadra   │
└────────────────────────────────────────────────────────────────────────┘
```

### Cambios concretos

| # | Cambio | Qué gana el usuario |
|---|---|---|
| P0 | **Filtro de fábrica "Todas las deudas"** (pedido del usuario, 28-nov): al abrir la pestaña se ve todo lo que deben los clientes hasta hoy, sin importar cuándo se generó la deuda. Las fechas (Este mes, Mes pasado, Personalizado) quedan como opción para ver *qué se cobró* en un rango | Lo primero que se ve es la deuda total, sin pensar en fechas |
| P1 | **3 tarjetas** en vez de 6: *Te deben*, *Vencido*, *Cobrado* | Se entiende en 3 segundos |
| P2 | **Una sola lista de clientes** ordenada por urgencia (vencidos primero), con filtro "Solo vencidos". Desaparece la sub-pestaña Alertas | Un solo lugar para saber a quién llamar |
| P3 | **Un solo semáforo por cliente** basado en el vencimiento: 🔴 vencido · 🟠 vence en ≤ 3 días · 🟢 al día · ⚪ sin fecha | Se acaba la contradicción "Al día" + "Vencido" |
| P4 | Tabla de 4 columnas: Cliente · Vendedor · Debe · Estado. Al tocar el cliente se ven sus notas y pagos del período (reemplaza la sub-pestaña Movimientos) | Menos columnas, detalle solo cuando se pide |
| P5 | Antigüedad como **una barra de colores en una línea** bajo "Te deben" | Mismo dato, sin ocupar media pantalla |
| P6 | **"Cuadre contable" plegable**, cerrado por defecto. Si algo no cuadra, se abre solo y se pinta en rojo | Lo técnico no estorba, pero los errores no se esconden |
| P7 | Selector de período con 4 opciones: Este mes, Mes pasado, Esta semana, Personalizado | Menos botones |
| P8 | **Un botón "PDF"** con menú: Resumen / Detallado · Descargar / Imprimir | 1 control en vez de 3 |
| P9 | **Proveedores (CxP)** pasa a su propia pestaña "Por pagar" o al módulo de Proveedores | Cada cosa en su lugar |
| P10 | Vocabulario único: "notas" (no cargos), "pagos" (no abonos), "Por cobrar" (no CxC), "Pago contra entrega" (no COD). Sin "ledger" ni "neto" | Lenguaje del negocio |
| P11 | Saldo a favor y "Pagos de más" en **una línea informativa** bajo las tarjetas, solo si hay montos | Visible sin ruido |
| P12 | Limpieza interna: borrar bloque comentado y cifra sin uso; renombrar `diasSinPago` → `diasNotaMasVieja` | Menos riesgo en cambios futuros |

### Qué NO cambia

- Los cálculos de dinero (archivo `cxcPeriodReport.js`, ya probado) se mantienen; solo cambia **qué se muestra y cómo**.
- Los PDF Resumen y Detallado siguen existiendo igual.

### Orden sugerido (por fases)

1. **Fase 1 (rápida, poco riesgo):** P0, P3, P7, P8, P10, P12.
2. **Fase 2:** P1, P5, P6, P11 (rediseño del Resumen).
3. **Fase 3:** P2, P4, P9 (unir listas y mudar Proveedores).

## Probadores automáticos (regla OP-2026-105)

Esta auditoría no cambia nada. Si se implementa la propuesta, **sí hay probadores afectados** (corregido el 28-nov; la primera versión decía que no había ninguno, y era un error):
- `scripts/test-cxc-reporte-ui.mjs` (probador en navegador contra staging) busca textos de esta pantalla ("Saldo inicial (deuda)", "Cuadre de movimientos", "Movimientos (3)").
- `mobileResponsiveContract077.test.js` exige clases de las tarjetas (`KpiCard`).
- `scripts/smoke-cxc-reporte-produccion.mjs` usa el cálculo del reporte (no la pantalla).
- Verificador diario, Auditor de saldos y avisos del servidor: no afectados.

El detalle y qué se hace con cada uno está en el [plan](../plans/OP-2026-114_plan-simplificar-reporte-cxc.md#5-probadores-automáticos-afectados-regla-op-2026-105).

## Pendiente

- ~~Decisión del usuario sobre qué fases implementar~~: Fases 0–2 publicadas (#104); Fase 3 lista y pendiente de publicar; Fase 4 desde el 13-dic. Detalle en el [plan](../plans/OP-2026-114_plan-simplificar-reporte-cxc.md#resultado-de-la-fase-3-2026-11-29).
- ~~Verificar la diferencia de $0,34~~ hecho (ver hallazgo 2).
