# OP-2026-123 — Sobrante en abonos (Saldo a Favor / Vuelto), Cierre Diario y Pagos Combinados

**Fecha:** 2026-11-30 · **Plan:** [OP-2026-123](../plans/OP-2026-123_plan-abono-sobrante-cxc.md) · **Solicitud de cambio:** [#127](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/127) · **Estado:** **Publicado en producción el 2026-11-30** (`oyfyuszgjwcepjpngclv` migración `329` aplicada con `0` centavos alterados + `spupqgkdsgohxxfoxydl` migración `338` en staging).

## En resumen

- **Qué problema resuelve:** Antes, si un cliente debía **\$113,98** y entregaba **\$370,00** (por ejemplo, una transferencia grande o efectivo de alta denominación), la ficha del cliente se bloqueaba en rojo y obligaba a caja a partir el cobro a mano en dos pantallas distintas.
- **Qué hace ahora en staging:**
  1. **Manejo inteligente del sobrante en Abonos:** muestra qué despachos se están cubriendo y, si el monto supera la deuda, exige elegir conscientemente entre **Pasar sobrante a Saldo a Favor**, **Se entregó vuelto al cliente** o **Ajustar monto a la deuda exacta**. Si se elige Saldo a Favor, liquida la deuda (\$113,98 → deuda \$0,00) y carga el sobrante (\$256,02) en **un solo paso seguro** sin crear jamás *"pagos de más"* escondidos.
  2. **Cuadre exacto en el Cierre Diario (`finanzas-sync`):** lee línea por línea los abonos combinados y suma en su cartera real el dinero líquido que entra en la ficha como Saldo a Favor, sin contarlo dos veces en devoluciones, excedentes de despachos, cruces ni cuando el cliente gasta ese saldo días después.
  3. **Pagos combinados y Anulación en pareja:** activa **"+ Agregar otra forma de pago"** en abonos y saldos a favor y enlaza ambas mitades con la etiqueta **"Pago dividido"** para poder **anular el pago completo junto** (bloqueándolo si el cliente ya gastó parte de ese saldo a favor). *(Por decisión del dueño al revisar en vivo en staging, se retiró el recuadro de comprobante por WhatsApp porque no se usará).*

---

## Evidencia de pruebas y verificación

| Nivel de verificación | Resultado | Detalle verificable |
|---|---|---|
| **Batería principal (`vitest` + `vite build`)** | **150/150 suites (`1.432/1.432` pruebas) + PWA OK** | Incluye 4 arneses nuevos (`abonoSobranteOp123`, `abonoSobranteCxcOp123`, `finanzasSyncSaldoFavorOp123`, `abonoModalContratoOp123`) y guardias de `OP-110` / `OP-119`. |
| **Batería propia de staging (`construacero-staging`)** | **50/50 suites (`437/437` pruebas) + PWA OK** | Conserva intactas las funciones previas en pruebas (`OP-088` y `OP-091` de préstamos). |
| **Ensayo de migración + vuelta atrás en staging** | **PASS (`2,9 s`, 0 pérdidas)** | Aplicada `338`, ensayada `338_rollback` (`1.351/1.351` clientes · deuda `\$84.436,92` · favor `\$675,41` idénticos) y reaplicada `338`. |
| **Prueba financiera en vivo (`smoke-op123-staging.mjs`)** | **15/15 PASS (`0` residuos)** | Pago mixto de \$370 (\$200 Efectivo \$ + \$170 Pago Móvil) sobre deuda de \$113,98 → deuda `\$0,00`, favor `\$256,02`, `v_cxc_pagado_de_mas = 0`, doble clic frenado, bloqueo de Cruce (`400`), bloqueo de anulación con saldo usado (`400`), anulación en pareja archivada (`2` copias), opción de vuelto entregado OK y sellos SHA-256 íntegros (`1.000` filas revisadas). |
| **Prueba visual en navegador real (`test-op123-abono-sobrante-ui.mjs`)** | **11/11 PASS (`0` errores JS, `0` residuos)** | Recorrido completo en Chromium contra `https://construacero-staging.luigistorelogistics.workers.dev` con 3 capturas verificadas (pago combinado + sobrante, recibo WhatsApp + etiquetas *Pago dividido*, y modal de anulación en pareja). |

---

## Guardarraíles activos (G1–G8)

1. **G1 (Turno único y deuda fresca):** si otro operador cobró un segundo antes y la deuda cambió, frena el guardado (`DEUDA_CAMBIO_REINTENTAR`) en vez de guardar un reparto desactualizado.
2. **G2 (Cero *"pagos de más"*):** el abono nunca supera la deuda real; el sobrante entra como `credito`, manteniendo `v_cxc_pagado_de_mas` en **\$0,00**.
3. **G3 (Prohibido saldo a favor sin dinero real):** bloquea generar saldo a favor o vuelto desde `Cruce`, `Saldo a favor`, `Donación` o `Ajuste de cuenta` (`EXCEDENTE_NO_MONETARIO`).
4. **G4 (Partición exacta al centavo):** las formas de pago del abono suman exactamente la deuda cubierta y las del saldo a favor exactamente el sobrante, evitando alertas rojas de *"pagos sin clasificar"* en *Por cobrar*.
5. **G5 (Cero doble conteo en Cierre Diario):** solo suman en caja los `credito` sin `despacho_id` y con forma de pago monetaria real.
6. **G6 (Huella única anti-doble-clic):** protege tanto el abono como el saldo a favor hermano (`idempotency_key` y `:favor`).
7. **G7 (Protección al anular en pareja):** impide anular el pago completo si el cliente ya consumió todo o parte del saldo a favor (`CREDITO_PAREJA_YA_USADO`).
8. **G8 (Auditoría 2.0):** acciones `REGISTRAR_ABONO_CON_SOBRANTE`, `ANULAR_PAGO_DIVIDIDO` y `ANULAR_PAGO_DIVIDIDO_RECHAZADO` registradas en `auditoria_catalogo` (`sensible`, ocultas a `supervisor`).

---

## Impacto en probadores e inspectores automáticos (Regla OP-2026-105)

| Probador / Inspector | ¿Cómo impacta este cambio? | Ajuste realizado / Estado |
|---|---|---|
| **Verificador diario de ventas reales en staging (12:00 a. m. L–S, `verificador-diario-staging.yml`)** | Copia filas de producción hacia staging sin enviar `pago_grupo_id`; al ser columna opcional (`NULL` por defecto), sigue replicando sin ningún roce. | Verificado por diseño y esquema en `spupqgkdsgohxxfoxydl`. |
| **Probador nocturno completo en staging (1:00 a. m., `staging-e2e-nightly.yml`)** | Corre contra `construacero-staging` y `spupqgkdsgohxxfoxydl`. La función `cxc_registrar_abono_atomico` mantuvo su misma firma exacta de 13 argumentos (`p_meta`), por lo que todos los abonos simples funcionan idénticos. | Compatible al 100 %; vigilar corrida automática de la 1:00 a. m. |
| **Auditor de saldos y comisiones en producción (2:00 a. m., `auditor-saldos-main.yml`)** | Producción no se tocó en esta etapa. Además, cuando se publique en producción, partir el cobro en `abono` exacto + `credito` mantiene `columnas == historial` y `v_cxc_pagado_de_mas = $0`. | Comprobada la misma consulta en staging (`0` pagos de más). |
| **Pruebas automáticas (`vitest` / Auditoría 2.0)** | `auditoriaCoberturaOp110.test.js` revisa que toda acción nueva exista en el catálogo. | Actualizada para incluir `329_abono_sobrante_y_pareja.sql` y sumadas 4 suites nuevas (`150/150` en verde). |
| **Avisos programados del servidor (`wrangler.toml`)** | El aviso matutino de cobranza (8:00 a. m.) lee `saldo_pendiente`; al saldarse en \$0,00 deja de avisar cobro pendiente como corresponde. | Sin cambios requeridos. |

---

## Publicación en Producción (2026-11-30)

- **Respaldo previo guardado fuera de GitHub:** instantánea pre-aplicación guardada en `construacero-backups/op-2026-123-prod-precheck/snapshot-pre-apply-2026-11-30T18-17-28-317Z.json`.
- **Migración `329_abono_sobrante_y_pareja.sql` aplicada y verificada al centavo (`oyfyuszgjwcepjpngclv`):**
  - Antes: `1.329` clientes · deuda `\$81.372,52` · saldo a favor `\$680,77` · `1.078` filas CxC · `3` pagos de más viejos (`\$2.007,00`).
  - Después: `1.329` clientes · deuda `\$81.372,52` · saldo a favor `\$680,77` · `1.078` filas CxC · `3` pagos de más viejos (`\$2.007,00`) · `0` sobrecargas de `cxc_registrar_abono_atomico` · `pago_grupo_id = true` · `cxc_anular_pago_dividido = true`.
- **Solicitud de cambio [#127](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/127) fusionada en `main`:** dispara el despliegue automático de Cloudflare Workers (`listo-pos-cotizaciones`).
- **Staging limpio:** eliminada la cuenta demostrativa temporal (`demo-op123@construacero.staging`) con `0` residuos.
