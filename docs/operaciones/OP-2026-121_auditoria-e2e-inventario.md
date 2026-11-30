# OP-2026-121 — Auditoría de las pruebas e2e y de la lógica de inventario

- **Fecha:** 2026-11-30
- **Tipo:** revisión de solo lectura. No se cambió código ni datos. Producción solo se consultó con lecturas.

## En resumen

- **No encontré ningún error activo en el inventario.** Las 1.414 pruebas automáticas pasan, el Probador nocturno de staging lleva 5 corridas seguidas en verde (la última falla fue el 27-nov y ya se arregló en OP-104), y en producción el Kardex está limpio.
- **Lo que sí hay son 3 cosas por mejorar** (no son fallas en vivo): el Probador no cubre algunos flujos, 23 productos siguen en negativo, y el Auditor de saldos falla cada día por comisiones (ya registrado en OP-118, no es de inventario).

## Qué se comprobó en producción (solo lectura)

| Revisión | Resultado |
|---|---|
| Movimientos del Kardex cuyo cálculo (antes ± cantidad = después) no cuadra | **0 de 8.198** |
| Saltos entre un movimiento y el siguiente del mismo producto | 61 en total, **0 en los últimos 30 días** (son historia vieja ya conocida, OP-067) |
| Productos cuyo stock no coincide con su último movimiento | **0 de 486** |
| Despachos recientes (desde el nº 4950): aprobados con egreso correcto, anulados/pendientes sin egreso vivo | Todo cuadra. 14 líneas parecían dobles, pero eran despachos que se devolvieron a pendiente y se aprobaron otra vez (el reingreso lleva otra referencia; ejemplo #5046) |

## Hallazgos

1. **Cobertura del Probador (mejorable) — ARREGLADO en la parte 2 de este caso.** No probaba: conteo físico, revertir un movimiento desde el Kardex ni que la ficha del producto no pise el stock.
2. **Chequeo de continuidad y guardarraíl de stock negativo.** Corrección a mi primera lectura: el chequeo real de continuidad del Probador (`health_kardex_continuity`) sí revisa la cadena completa de los 2 productos de prueba; la versión débil (últimas 100 filas) es solo del modo antiguo. Lo que sí era corto: el guardarraíl de stock negativo solo miraba 1 de los 2 productos — ARREGLADO.
3. **23 productos activos con stock negativo en producción** (el mayor: cabilla 12 mm, −279; último movimiento 26-nov). Es un tema de datos/operación (ventas anticipadas o compras sin cargar), no de código; conviene que alguien los cuadre con conteo físico.
4. **Detalle menor:** el paso 25 del Probador dice "compromete 10u" pero verifica que el stock bajó a 90 (texto desactualizado). `handleClearInventory` no valida el origen de la petición como los demás (solo lo usa el rol desarrollador).

## Probadores afectados (regla OP-105)

Ninguno cambió. Propuesta para un caso aparte: agregar al Probador nocturno pasos de conteo físico, revertir Kardex y continuidad completa.

## Pendientes / sin verificar

No se ejecutó el Probador en vivo hoy; se usó el resultado de sus corridas en GitHub. Nada de este caso toca código.

## Parte 2 — Mejoras al Probador nocturno (hecho)

Se agregaron **5 pasos nuevos** (42.9 a 42.13) en `construacero-staging/scripts/test-e2e-staging.mjs`, todos de efecto neto cero en el stock para no alterar los pasos siguientes:

| Paso | Qué comprueba |
|---|---|
| 42.9 | Editar la ficha de un producto con un stock distinto se rechaza (400) y no deja movimientos |
| 42.10–42.11 | Conteo físico: suma +2, el reintento con la misma clave no duplica, un conteo con stock desactualizado se rechaza (409), contar lo mismo no crea movimientos, y el Kardex queda con origen `conteo_fisico` |
| 42.12–42.13 | Revertir ese conteo desde el Kardex: el stock vuelve, queda el reverso exacto, una segunda reversión se rechaza (409) y un movimiento de despacho no se deja revertir (400) |

Otros ajustes: el guardarraíl de stock negativo mira los 2 productos; se corrigió el texto del paso 25; el nombre del paso en `staging-e2e-nightly.yml` ya no dice "75 pasos" (decía una cifra vieja).

**Verificado en vivo:** corrida manual en GitHub Actions sobre esta rama (`#46355776018`): **128/128 pasos, 0 fallidos, 69 s**, todo en staging.

**Pendiente:** la edición profunda de un despacho sigue sin paso propio en el Probador (la cubre `audit-despacho-edicion-profunda.mjs`, que corre aparte); queda como mejora futura.
**Estado de publicación:** rama `docs/op-117-auditoria-e2e-inventario`, sin solicitud de cambio todavía.
