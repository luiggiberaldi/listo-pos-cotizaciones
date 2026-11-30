# OP-2026-119 — Auditoría de las pruebas e2e y de la lógica de inventario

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

1. **Cobertura del Probador (mejorable).** El Probador nocturno no prueba: conteo físico, revertir un movimiento desde el Kardex, edición profunda de un despacho, ni que la ficha del producto ya no pise el stock. Hoy esas partes solo las cubren las pruebas de código (vitest) y revisiones manuales.
2. **Chequeo de continuidad débil.** `health_kardex_continuity` solo mira la aritmética de las últimas 100 filas; no detecta saltos entre movimientos ni productos desfasados. La consulta de arriba sí lo haría. `health_stock_negativo_guard` solo mira el producto de prueba.
3. **23 productos activos con stock negativo en producción** (el mayor: cabilla 12 mm, −279; último movimiento 26-nov). Es un tema de datos/operación (ventas anticipadas o compras sin cargar), no de código; conviene que alguien los cuadre con conteo físico.
4. **Detalle menor:** el paso 25 del Probador dice "compromete 10u" pero verifica que el stock bajó a 90 (texto desactualizado). `handleClearInventory` no valida el origen de la petición como los demás (solo lo usa el rol desarrollador).

## Probadores afectados (regla OP-105)

Ninguno cambió. Propuesta para un caso aparte: agregar al Probador nocturno pasos de conteo físico, revertir Kardex y continuidad completa.

## Pendientes / sin verificar

No se ejecutó el Probador en vivo hoy; se usó el resultado de sus corridas en GitHub. Nada de este caso toca código.
