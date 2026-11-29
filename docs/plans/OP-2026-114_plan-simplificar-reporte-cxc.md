# Plan OP-2026-114 — Simplificar Reportes → Crédito ("Por cobrar")

**Fecha:** 2026-11-28 · **Origen:** [auditoría OP-2026-114](../operaciones/OP-2026-114_auditoria-simplificar-reporte-cxc.md) · **Estado:** Fases 0, 1 y 2 **publicadas en producción el 2026-11-29** (solicitud #104, unión `1200196f`). **Fase 3 publicada en producción el 2026-11-29** (solicitud #108, unión `0ea19b3c`). Fase 4 pendiente. La Fase 4 (quitar `diasSinPago` y cerrar) puede hacerse desde el **2026-12-13**.

## En resumen

- La pestaña pasa a llamarse **"Por cobrar"**. Al abrirla muestra **todas las deudas** (sin fechas), con **3 números** (Te deben · Vencido · Cobrado), **una sola lista de clientes** con un semáforo claro y **un solo botón de PDF**.
- Se hace en **3 fases**, cada una con su propia solicitud de cambio, de modo que se pueda deshacer por separado.
- **Arneses** (pruebas que "sujetan" el trabajo): antes de cambiar la pantalla se guarda una "foto" de las cifras actuales. Al final, la pantalla nueva debe dar **exactamente los mismos montos**.
- **Guardarraíles** (límites que no se cruzan): las cuentas de dinero no se tocan, los PDF no se rompen, los permisos por rol siguen igual y durante 2 semanas queda un enlace a la **vista anterior**.

Analogía: es remodelar la vitrina de una tienda sin tocar la caja registradora. Los arneses son la balanza con la que comprobamos que, después de remodelar, el dinero que se ve sigue siendo el mismo.

---

## 1. Qué NO se toca (guardarraíles de base)

| # | Guardarraíl | Cómo se vigila |
|---|---|---|
| G1 | **Las cuentas de dinero no cambian.** El archivo que calcula el reporte (`src/utils/cxcPeriodReport.js`) solo puede **recibir agregados** (datos nuevos), nunca cambios en fórmulas existentes. | Sus 14 pruebas actuales (`cxcPeriodReport.test.js`) deben seguir en verde sin editarlas. Si alguna fase necesita editar una prueba existente, se para y se consulta. |
| G2 | **Las consultas a la base de datos no cambian** (`useReportePeriodoCxC.js`). El modo "Todas" usa `rangoTodasLasDeudas(hoy)`: un rango de 30 días que termina hoy, marcado con `modo: 'todas'`. La deuda sale igual que sin rango (probado en H2 y en producción con H7), y los 30 días solo definen qué se muestra como "Cobrado". | No se usa `rango = null` porque el PDF lo trataría como "solo hoy" y porque sin rango no se cargan los clientes que ya pagaron todo ("Cobrado" saldría incompleto). Se mide el tiempo (H7). |
| G3 | **Los PDF Resumen y Detallado siguen saliendo igual** para cualquier rango de fechas. | `op101Fase3Financieros.test.js` en verde y el arnés H6. |
| G4 | **Permisos por rol iguales.** La pestaña sigue visible solo para Administración, Desarrollador y Jefe (`ROLES_GERENCIA`). La consulta sigue filtrando por vendedor si el rol no es privilegiado. | Arnés H3 (contrato) comprueba que `ROLES_GERENCIA` y `esPrivilegiado` no cambian. |
| G5 | **Sin tablas, permisos ni acciones nuevas en la base.** Por eso no aplica la regla de Auditoría 2.0 (OP-2026-110): no hay cámaras ni catálogo que agregar. | Revisión en cada solicitud de cambio: el diff no toca `supabase/`, `worker/` ni migraciones. |
| G6 | **Cada fase se puede deshacer sola**: una rama y una solicitud de cambio por fase. | Si una fase falla en producción, se revierte esa solicitud de cambio sin tocar las demás. |
| G7 | **Vista anterior disponible 2 semanas** (solo gerencia): enlace "Ver vista anterior" al pie. Se retira en una fase 4 corta. | Fecha de retiro anotada en el registro. |

---

## 2. Arneses (pruebas que sujetan el trabajo)

Se construyen **antes** de tocar la pantalla (Fase 0).

| # | Arnés | Qué comprueba | Dónde |
|---|---|---|---|
| H1 | **Funciones de la vista simple, aisladas y probadas.** Nuevo archivo `src/utils/cxcVistaSimple.js` con: `resumenPorCobrar(cxcData)` → `{ teDeben, clientesConDeuda, vencido, clientesVencidos, cobrado }`; `estadoCliente(diasRestantes)` → `vencido / porVencer / alDia / sinFecha`; `ordenarPorUrgencia(clientes)`. | Pruebas `cxcVistaSimple.test.js`: cliente con nota de 20 días y plazo de 7 → **vencido** (nunca "al día"); límites 0, 3 y 4 días; orden vencidos → por vencer → al día → sin fecha. | `src/utils/__tests__/` |
| H2 | **Invariantes del dinero** (reglas que siempre deben cumplirse). | `teDeben` = suma del saldo de la lista de clientes (±$0,01) · `vencido` ≤ `teDeben` · suma de las barras de antigüedad = `teDeben` · con `rango = null` la fecha de corte es hoy · `cobrado` = `kpis.totalCobrado`. | `cxcVistaSimple.test.js` |
| H3 | **Contrato de la pantalla** (lectura del código, como el ya existente `mobileResponsiveContract077.test.js`). | El filtro de fábrica es "Todas las deudas" · no existe columna "Riesgo" · no aparecen las palabras "ledger", "CxC al cierre" ni "COD" en textos visibles · hay un solo botón de PDF · Proveedores no está dentro de esta pestaña · `ROLES_GERENCIA` sin cambios · `KpiCard` conserva sus clases (hoy lo exige `mobileResponsiveContract077`). | `src/utils/__tests__/cxcPantallaContrato114.test.js` |
| H4 | **"Foto" de las cifras antes y después** (prueba de paridad). | Con un juego de datos fijo, el reporte viejo y la vista nueva muestran los mismos montos: te deben = "CxC al cierre", cobrado = "Cobros en dinero", vencido = suma de alertas vencidas. | `cxcVistaSimple.test.js` (datos de ejemplo en `__fixtures__`) |
| H5 | **Probador en navegador contra staging** (`scripts/test-cxc-reporte-ui.mjs`), actualizado a los textos nuevos y con un caso nuevo: una **deuda de un mes anterior** debe verse al abrir la pestaña sin tocar fechas. | Hoy busca "Saldo inicial (deuda)", "Cuadre de movimientos" y "Movimientos (3)": se cambian a lo nuevo **en la misma fase** que cambia cada texto. | `scripts/` |
| H6 | **PDF en modo "Todas".** Hoy, si al PDF le llega "sin fechas", se titula "Cobranza del Día" y **solo lista los pagos de hoy** (`cxcPDF.js`, líneas 85–92). | Prueba: modo "Todas" → título "Todas las deudas al DD/MM/AAAA", sin recortar pagos a hoy; con rango de fechas, mismo resultado que antes. | `src/services/__tests__/cxcPdfModoTodas114.test.js` |
| H7 | **Revisión en producción, solo lectura** (`scripts/smoke-cxc-reporte-produccion.mjs`), ampliada. | Con `rango = null`: `teDeben` = suma de `saldo_pendiente` de los clientes activos (±$0,01), y el reporte carga en **≤ 3 s**. | `scripts/` |
| H8 | **Página de ensayo** (como en OP-2026-113): la pantalla nueva con datos inventados, para revisarla en el navegador en computadora y en celular (375 px) sin iniciar sesión. | Revisión visual y captura de pantalla para el documento. | `tmp/` (no se sube) |

---

## 3. Fases

### Fase 0 — Arneses primero (sin cambios visibles)

1. Crear `cxcVistaSimple.js` con H1 + H2 + H4 y sus pruebas.
2. Crear H3 en modo "por venir": cada regla se activa en la fase que la cumple.
3. Corregir el PDF para el modo "Todas" (H6), sin cambiar nada con fechas.

**Terminado cuando:** `npm test` en verde (todas las suites) y el cálculo (`cxcPeriodReport.js`) sin cambios.

### Fase 1 — Lo rápido y de poco riesgo

| Cambio | Detalle |
|---|---|
| P0 | Filtro de fábrica **"Todas las deudas"** (`rangoTodasLasDeudas(hoy)`), como primera opción del selector. Las fechas quedan para ver "qué se cobró en ese período". |
| P7 | El selector de esta pestaña muestra solo: Todas las deudas · Este mes · Mes pasado · Esta semana · Personalizado (los botones "Sábado" y "Corte viernes–jueves" siguen en Comisiones). Se hace con una opción del componente `DateRangeSelector`, sin cambiar las demás pestañas. |
| P3 | Un solo semáforo por cliente usando `estadoCliente` (adiós a la columna "Riesgo"). |
| P8 | Un botón **PDF** con menú: Resumen / Detallado · Descargar / Imprimir. |
| P10 | Palabras: "Por cobrar", "notas", "pagos", "Pago contra entrega". Sin "ledger" ni "neto". |
| P12 | Limpieza: borrar el bloque viejo comentado y la cifra `balanceNeto` sin uso. **El renombre de `diasSinPago` se hace con alias**: se agrega `diasNotaMasVieja` y se mantiene el nombre viejo hasta la fase 4, porque lo usan `cxcPDF.js` y `useCuentasCobrar.js`. |

**Arneses que se actualizan:** H3 (reglas de fase 1), H5 (textos nuevos + deuda de mes anterior), H6.

### Fase 2 — Nuevo resumen

| Cambio | Detalle |
|---|---|
| P1 | 3 tarjetas: Te deben · Vencido · Cobrado (en modo "Todas", Cobrado muestra **los últimos 30 días** y lo dice). |
| P5 | Antigüedad en una sola barra de colores. |
| P6 | "Cuadre contable" plegable; **se abre solo y en rojo si algo no cuadra** (nunca se esconde un error). |
| P11 | Saldo a favor y "Pagos de más" en una línea informativa, solo si hay montos. |

**Guardarraíl extra:** el aviso rojo de diferencias (`revisionesSaldoActual`) debe seguir viéndose sin abrir nada. Lo comprueba H3.

### Fase 3 — Una sola lista

| Cambio | Detalle |
|---|---|
| P2 | Alertas y Clientes se unen en una lista ordenada por urgencia, con filtro "Solo vencidos". |
| P4 | 4 columnas (Cliente · Vendedor · Debe · Estado). Al tocar un cliente se ven sus notas y pagos (reemplaza la sub-pestaña Movimientos). |
| P9 | Proveedores sale de esta pestaña. **Antes de quitarlo** se confirma que `ProveedoresView` muestra el saldo por pagar de cada proveedor y su total (hoy ya usa `saldo_pendiente`). Si le falta el total, se agrega ahí primero. |

**Arneses que se actualizan:** H5 (lista unida, detalle del cliente), H3 (sin sub-pestañas Alertas, Movimientos ni Proveedores).

### Fase 4 — Cierre (2 semanas después)

- Quitar el enlace "Ver vista anterior" y su código.
- Quitar el alias `diasSinPago` y dejar solo `diasNotaMasVieja`, actualizando `cxcPDF.js` y `useCuentasCobrar.js`.

---

## Resultado de la Fase 0 (2026-11-28)

| Arnés | Resultado |
|---|---|
| H1, H2, H4 · `src/utils/cxcVistaSimple.js` + `cxcVistaSimple.test.js` | 15 pruebas en verde. Una prueba deja demostrado el error del semáforo viejo: nota de 27 días vencida hace 12 → antes "Al día", ahora "vencido". |
| H3 · `cxcPantallaContrato114.test.js` | 4 guardarraíles activos (roles, filtro por vendedor, cálculo único, diferencias visibles) y 10 reglas por fase en espera (`it.todo`). |
| H6 · `cxcPDF.js` + `cxcPdfModoTodas114.test.js` | Modo "Todas": título "Todas las deudas al …", cobros de los 30 días (antes, sin rango, solo los de hoy) y archivo `Reporte_CxC_<TIPO>_TODAS_AL_<fecha>.pdf`. Con fechas normales el PDF sale igual que antes (también lo confirma `op101Fase3Financieros.test.js`). |
| H7 · `smoke-cxc-reporte-produccion.mjs` | Corrido en **producción, solo lectura**, el 28-nov: 13/13 comprobaciones en verde. Te deben **$81.740,52** (19 clientes) = suma real de saldos · Vencido **$43.807,20** (14 clientes) · Cobrado en 30 días **$77.732,09** · carga en **1,50 s** (límite 3 s). Además ahora pide todas las páginas (antes se cortaba en 1.000 filas sin avisar). |
| $0,34 (hallazgo 2) | **Explicado, no es error de dinero:** $8,10 de saldo a favor al inicio − $7,76 pagados de más al cierre = $0,34. Las tarjetas "brutas" no los cuentan y el total sí. |
| `cxcPeriodReport.js` (G1) | Sin cambios; sus 14 pruebas siguen en verde sin editarlas. |

H5 (probador en navegador) y H8 (página de ensayo) se usan desde la Fase 1, cuando cambie la pantalla.

## Resultado de la Fase 1 (2026-11-29)

| Cambio | Hecho |
|---|---|
| P0 | La pestaña abre en **"Todas las deudas"** (`rangoTodasLasDeudas`). Botón propio agregado al selector con la opción nueva `presetsExtra` de `DateRangeSelector` (las demás pantallas no cambian). |
| P7 | Esta pestaña oculta Hoy, Ayer, Sábado y Corte viernes–jueves. Quedan: Todas las deudas · Esta semana · Este mes · Mes pasado · Personalizado. (Se ocultaron también Hoy y Ayer: la plantilla de la fase decía 4 opciones + Personalizado.) |
| P3 | Columna "Riesgo" eliminada; un solo semáforo `EstadoCxcBadge` con `estadoCliente` en escritorio y celular. La columna "Antigüedad" pasa a "Nota más vieja". |
| P8 | Un botón **PDF** con menú Resumen/Detallado × Descargar/Imprimir (se cierra con Escape o tocando fuera). |
| P10 | Pestaña "Por cobrar"; tarjetas *Deuda al inicio, Notas a crédito, Pagos aplicados, Cobrado en dinero, Te deben*; "Cuadre contable"; *Contra entrega*; sin "ledger", "Neto:" ni "CxC al cierre". Plurales corregidos ("1 cliente", "1 nota"). |
| P12 | Borrado el bloque viejo comentado (~65 líneas) y `balanceNeto`. Agregado el dato `diasNotaMasVieja` en `cxcPeriodReport.js` (solo se **agrega**; `diasSinPago` se mantiene hasta la Fase 4, como manda G1). |

**Comprobaciones:**
- H3 (contrato): las 6 reglas de la Fase 1 activas y en verde. Se detectó y corrigió una regla que había quedado escrita con un carácter invisible y pasaba sin comprobar nada.
- `mobileResponsiveContract077.test.js` exigía el selector viejo `formato-reporte-cxc`; se cambió para exigir que sigan las **dos** opciones (Resumen y Detallado) dentro del menú. Mismo objetivo, nueva forma.
- H5 (probador en navegador contra **staging**, `scripts/test-cxc-reporte-ui.mjs`): **28/28 en verde**, con datos temporales que se borran solos. Se actualizó a los textos nuevos y a fechas **relativas a hoy** (antes estaban fijas en sep/oct-2026 y ya habían caducado). También estaba roto desde antes por el rediseño de la pantalla de operadores ("Selecciona tu usuario…" e "Ingresa tu PIN" quedaron ocultos en escritorio); se arregló. Caso nuevo comprobado: una deuda de hace 70 días se ve al abrir, en rojo "Vencido hace 55 días", y "Te deben" la incluye.
- **Aviso de deudores y vencidas (pedido del usuario el 29-nov, adelantado de la Fase 2):** el aviso naranja decía "37 notas en alerta (de 15 clientes) · 35 vencidas · $44.289" y **mezclaba** en el monto las notas vencidas con las que vencen pronto. Ahora dice, por ejemplo: *"19 clientes te deben $81.740,52 · 14 tienen notas vencidas (35 notas, $43.807,20) · 2 notas vencen en los próximos 3 días ($481,98)"* (cifras de producción del 28-nov). Es rojo si hay vencidas y gris si no. Usa `resumenPorCobrar` (se agregaron `porVencer`, `notasPorVencer` y `clientesPorVencer`, con pruebas). El probador en staging pasó a **30/30** con dos revisiones nuevas del aviso.
- Para correrlo se usaron las puertas locales **5173** (pantalla) y **8798** (servidor), porque la 4173 la usa otro proyecto del usuario (Precios al Día).
- **No verificado todavía:** vista en celular (375 px) de la tabla de clientes con el semáforo nuevo; queda para la revisión visual de la Fase 2.

## Resultado de la Fase 2 (2026-11-29)

Pedido del usuario: *"déjalo lo más simple, sin datos innecesarios"*.

| Antes | Ahora |
|---|---|
| Aviso naranja + 6 tarjetas (Deuda al inicio, Notas a crédito, Pagos aplicados, Cobrado en dinero, Te deben, Saldo a favor actual) | **3 tarjetas:** *Te deben* (monto + clientes) · *Vencido* (monto + clientes + notas, y "N vencen en 3 días" si hay; al tocarla abre las vencidas) · *Cobrado* (últimos 30 días o las fechas elegidas). El aviso se quitó porque repetía lo mismo. |
| "Antigüedad de deuda": 4 barras grandes | **Una sola barra** de colores con su leyenda (solo los tramos que tienen deuda). |
| Cuadre siempre abierto | **"Cuadre contable" plegado**, con su estado en el título (✓ Cuadra / Revisar). **Se abre solo y en rojo** si hay diferencias de saldo, pagos sin forma de pago o diferencias por cliente. |
| Tarjeta "Saldo a favor actual" | Una **línea pequeña** "Saldo a favor de clientes / Pagos de más sin deuda", solo si hay montos. |

- Se borró la función `AgingBars` (ya no se usa).
- H3: reglas P1, P5, P6 y P11 activas (exactamente 3 tarjetas; sin las etiquetas viejas; cuadre `<details open={cuadreConProblema}>`).
- H5 (navegador contra staging): **30/30**. Comprueba las 3 tarjetas con sus montos, que las viejas ya no se ven, que el cuadre está plegado mostrando "✓ Cuadra" y que al abrirlo da 110 + 150 − 30 = 230.
- Ningún cálculo cambió: todo sale de `resumenPorCobrar` y `cxcPeriodReport.js` (sus pruebas siguen en verde sin editarlas).
- **Pendiente de verificar:** vista en celular (375 px). El probador abre en pantalla de escritorio.

## Publicación (2026-11-29)

| Paso | Resultado |
|---|---|
| Solicitud de cambio | [#104](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/104), unida a `main` → `1200196f` |
| Servidor (Cloudflare) | "Deploy Worker a Cloudflare" `#46266080267` en verde (este cambio no toca el servidor) |
| Sitio (Vercel producción) | En verde. El archivo publicado de Reportes contiene "Todas las deudas", "Por cobrar", "Cuadre contable" y "Te deben", y ya no contiene "CxC al cierre", "ledger no validado" ni "Saldo inicial (deuda)" |
| Revisión de producción, solo lectura (H7) | **13/13** tras publicar: Te deben **$81.740,52** (19 clientes) = suma real de saldos · Vencido **$44.289,18** (15 clientes; subió porque el 29-nov vencieron 2 notas más) · Cobrado 30 días **$70.596,28** · carga **1,38 s** |
| Revisor externo "Kilo Code Review" | En rojo en 1–2 s, igual que en todas las solicitudes (incluida #102, ya publicada): falla del servicio externo, no del código |

**No verificado en producción con sesión iniciada** (la revisión fue por el archivo publicado y por los cálculos). **Tampoco la vista en celular.**

**Nota sobre la regla G6:** se pidió una solicitud de cambio por fase; se publicaron juntas en #104, pero cada fase es un paso propio (`bebf8fdc` Fases 0–1, `1eb23b84` Fase 2) y se puede revertir por separado.

## Resultado de la Fase 3 (2026-11-29)

Pedido del usuario: seguir con la Fase 3 ("una sola lista").

| Antes | Ahora |
|---|---|
| 5 sub-pestañas: Resumen · Alertas · Clientes · Movimientos · Proveedores | **2:** *Resumen* y *Clientes (N)* |
| Alertas (una tarjeta por nota) repetía a los clientes de la lista | **Una sola lista "Clientes que deben"**, ordenada de fábrica por **Más urgente** (`ordenarPorUrgencia`: vencidos primero, luego por vencer, al día y sin fecha). Botón **"Solo vencidos (N)"** para ver solo a quienes tienen algo vencido. También se puede ordenar por *Mayor saldo* o *Nota más vieja*. |
| Tabla de clientes con 8 columnas | **4 columnas:** Cliente · Vendedor · Debe · Estado. En celular, tarjetas con lo mismo. |
| Sub-pestaña Movimientos (todos los clientes mezclados) | **Al tocar un cliente** se abre su detalle: *Debía al inicio · Notas · Pagos · Debe*, sus **notas por cobrar** (fecha, vencimiento, semáforo si está vencida o por vencer, saldo) y sus **movimientos** de las fechas elegidas (o de los últimos 30 días en "Todas las deudas"). |
| La tarjeta "Vencido" abría Alertas | Abre la lista de clientes con **"Solo vencidos" activo**. Se desactiva si no hay nada vencido. |
| Sub-pestaña Proveedores | **Sale de esta pestaña.** La pantalla **Proveedores** ahora dice arriba **"Total por pagar: $X (N con saldo)"**, calculado igual que antes en el reporte (proveedores activos con saldo, sin importar la búsqueda). Antes esa pantalla no mostraba el total. Los dos lugares los ven los mismos roles (administración, jefe, desarrollador). |

- Ningún cálculo de dinero cambió: todo sigue saliendo de `cxcPeriodReport.js` (G1) y `cxcVistaSimple.js`.
- El reporte ya no pide la lista de proveedores al abrirse (una consulta menos).
- El texto del cuadre ya no menciona proveedores.

**Arneses:**

| Arnés | Resultado |
|---|---|
| H3 · `cxcPantallaContrato114.test.js` | Las 2 reglas en espera de la Fase 3 pasan a **4 reglas activas**: solo Resumen y Clientes; orden por urgencia + "Solo vencidos" + tarjeta Vencido que lo activa; 4 columnas exactas y el detalle en celular y escritorio; sin proveedores en la pestaña y con el total en `ProveedoresView`. |
| H5 · `scripts/test-cxc-reporte-ui.mjs` (navegador contra staging) | **41/41** (antes 30). Nuevo: comprueba que ya no existen Alertas, Movimientos ni Proveedores; que la tarjeta Vencido abre la lista con "Solo vencidos (1)"; las 4 columnas; el detalle del cliente (debía al inicio $110 · notas $150 · pagos $30 · debe $230; 3 notas por cobrar: $80 vencida + $100 + $50; 3 movimientos +$100 / +$50 / −$30, sin la nota vieja de $120); que el filtro se quita; y **en celular (375 px)**: tarjetas en vez de tabla, detalle al tocar y nada se sale a lo ancho. Capturas en `tmp/cxc-reporte-ui/` (no se suben). |
| Todas las pruebas `vitest` | **143 archivos, 1.360 pruebas en verde** (4 nuevas). |
| `vite build` | Sin errores. |

**Incidente evitado al preparar la prueba:** la primera vez, el servidor local de prueba arrancó leyendo la dirección de la base de datos de **producción**, porque el archivo de llaves de staging (`construacero-staging/.dev.vars`) no trae `SUPABASE_URL` y entonces se usa la de `wrangler.toml`, que es la de producción. El servidor se cayó a los 5 segundos por otro motivo (faltaba la carpeta `dist`) y **no llegó a conectarse**; el probador, además, crea sus datos directamente en staging. Se corrigió agregando `SUPABASE_URL` de staging al archivo local `tmp/staging-local.dev.vars` (no se sube) y se comprobó en el registro del servidor antes de seguir. Regla para la próxima vez: **antes de correr `wrangler dev` con llaves de staging, confirmar que `SUPABASE_URL` apunta a `spupqgkdsgohxxfoxydl`**.

**Solicitud de cambio:** [#108](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/108) (commit `508f33ae`).

**Publicación (2026-11-29):**

| Paso | Resultado |
|---|---|
| Solicitud de cambio | [#108](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/108), unida a `main` → `0ea19b3c` |
| Servidor (Cloudflare) | "Deploy Worker a Cloudflare" `#46320265317` en verde (este cambio no toca el servidor) |
| Sitio (Vercel producción) | En verde. El archivo publicado de Reportes contiene "Clientes que deben", "Solo vencidos", "Notas por cobrar" y "Toca un cliente", y ya no contiene "Alertas de vencimiento", "Buscar movimientos" ni "Proveedores a los que les debemos". El de Proveedores contiene "Total por pagar". |
| Revisión de producción, solo lectura (H7) | **12 comprobaciones en verde, 0 fallos:** Te deben **$81.740,52** (19 clientes) = suma real de saldos · Vencido **$44.289,18** (15 clientes) · Cobrado 30 días **$70.596,28** · carga **1,10 s** |
| Revisor externo "Kilo Code Review" | En rojo, igual que en todas las solicitudes: falla del servicio externo, no del código |

**No verificado en producción con sesión iniciada** (se revisó el archivo publicado y los cálculos).

**Aparte (no lo causa este cambio):** el Auditor de saldos de producción (2:00 a. m.) viene en rojo desde el 26-nov por las comisiones ya conocidas en [OP-2026-112](../operaciones/OP-2026-112_reauditoria-op023-errores.md) (comisión del despacho anulado #1898, $170,64, y una fila de liberación). Esperan decisión de Administración.

**Pendiente de la Fase 3:**
- La línea "Total por pagar" de la pantalla Proveedores se comprobó con la prueba H3 y la construcción del sitio, **no se vio en pantalla** con sesión iniciada.
- G7 ("Ver vista anterior" durante 2 semanas) **no se implementó** en ninguna fase; la vuelta atrás es revertir la solicitud de cambio de cada fase.

## 4. Lista de comprobación de cada solicitud de cambio

- [ ] `npm test` en verde (incluye `cxcPeriodReport.test.js` sin editar, `op101Fase3Financieros.test.js` y `mobileResponsiveContract077.test.js`).
- [ ] `vite build` sin errores.
- [ ] El diff no toca `supabase/`, `worker/`, migraciones ni fórmulas de `cxcPeriodReport.js`.
- [ ] Revisión en la página de ensayo (H8), en computadora y en celular, con captura.
- [ ] Probador en navegador contra staging (H5) en verde.
- [ ] Después de publicar: revisión en producción de solo lectura (H7) en verde y tiempo ≤ 3 s.
- [ ] Documento del caso actualizado: número de la solicitud de cambio, commit y lo pendiente.
- [ ] README actualizado si cambia cómo se usa la pantalla (regla 5 de AGENTS.md).

---

## 5. Probadores automáticos afectados (regla OP-2026-105)

| Probador | ¿Afectado? | Qué se hace |
|---|---|---|
| Pruebas `vitest` | **Sí** | `mobileResponsiveContract077.test.js` exige clases de `KpiCard`: se conservan. Se agregan H1–H4 y H6. |
| `scripts/test-cxc-reporte-ui.mjs` (navegador contra staging) | **Sí** | Busca textos que cambian ("Saldo inicial (deuda)", "Cuadre de movimientos", "Movimientos (3)"). Se actualiza en cada fase (H5). |
| `scripts/smoke-cxc-reporte-produccion.mjs` (solo lectura en producción) | **Sí, se amplía** | Usa el cálculo, no la pantalla. Se agrega la comprobación con `rango = null` (H7). |
| Verificador diario en staging (12:00 a. m.) | **No** | Usa `construirReportePeriodoCxC`, que no cambia (G1). |
| Probador nocturno en staging (1:00 a. m.) | **No** (a confirmar) | No se encontraron pasos que naveguen a esta pestaña; igual se corre completo tras cada fase. |
| Auditor de saldos en producción (2:00 a. m.) | **No** | No usa la pantalla. |
| Avisos programados del servidor (`wrangler.toml`) | **No** | No se toca el servidor. |

---

## 6. Riesgos y cómo se cubren

| Riesgo | Cubierto por |
|---|---|
| La pantalla nueva muestra un monto distinto al de antes | H2, H4 y H7 (paridad e invariantes) |
| El PDF en modo "Todas" sale como "Cobranza del Día" | H6 |
| "Todas las deudas" tarda en cargar | `rango = null` evita la consulta extra; H7 mide ≤ 3 s |
| Un error de saldo queda escondido en el plegable | Guardarraíl de la fase 2 + H3 |
| Se pierde la vista de proveedores | P9: hecho en la Fase 3. `ProveedoresView` ya mostraba el saldo de cada proveedor; se le agregó el **Total por pagar** antes de quitar la sub-pestaña |
| Al usuario no le gusta el cambio | G7: vista anterior durante 2 semanas; G6: cada fase se revierte sola |

## 7. Pendiente antes de empezar

- Corregir el apartado de probadores de la auditoría OP-2026-114 (decía que ninguna prueba revisaba la pantalla; sí hay, ver sección 5). **Hecho en este mismo cambio.**
- ~~Verificar la diferencia de $0,34~~ **Hecho en la Fase 0**: es saldo a favor que cambió de cliente, no un error.
