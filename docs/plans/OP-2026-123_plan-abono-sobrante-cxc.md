# Plan OP-2026-123 — Sobrante en Abonos (Saldo a Favor / Vuelto), Cierre Diario y Pagos Combinados (Fase Staging)

*(Nota de numeración: en la conversación inicial se preparó como borrador 122, pero al crear la carpeta de trabajo aislada se detectó `construacero-op122` activa para otro documento, por lo que se tomó el siguiente libre: **OP-2026-123**).*

## En resumen

Cuando un cliente debe menos de lo que está pagando (por ejemplo, debe **\$113,98** en dos despachos y entrega **\$370,00**), hoy la ventana de abonos se bloquea en rojo y obliga a partir el pago a mano en dos pantallas distintas. Este caso implementa y verifica **primero en `staging`** (sin tocar producción):

1. **Sobrante inteligente en Abonos:** vista previa de despachos cubiertos y elección obligatoria del destino del sobrante (**Pasar a Saldo a Favor**, **Se entregó vuelto al cliente** o **Ajustar a la deuda exacta**), guardando en un solo paso seguro sin generar *"pagos de más"* escondidos.
2. **Cuadre exacto en el Cierre Diario (`finanzas-sync.js`):** desglose línea por línea de abonos con múltiples métodos y suma en carteras reales del dinero líquido que entra como Saldo a Favor, sin doble conteo en devoluciones ni al consumir ese saldo después.
3. **Pagos combinados, Anulación en pareja y Recibo para WhatsApp:** activación de **"+ Agregar otra forma de pago"** en abonos/créditos, enlace `pago_grupo_id` para anular juntos el abono y su saldo a favor hermano (bloqueándolo si ya fue consumido) y resumen listo para copiar a WhatsApp.

## Guardarraíles (G1–G8)

- **G1 (Turno único y deuda fresca):** bloqueo por cliente (`FOR UPDATE`) y verificación de que la deuda no haya cambiado en paralelo (`DEUDA_CAMBIO_REINTENTAR`).
- **G2 (Cero pagos de más):** el abono nunca supera la deuda exacta; el sobrante va a `tipo = 'credito'` (`v_cxc_pagado_de_mas = $0,00`).
- **G3 (Sin saldo a favor desde métodos internos):** bloqueado generar saldo a favor desde `Cruce`, `Saldo a favor`, `Donación` o `Ajuste de cuenta` (`EXCEDENTE_NO_MONETARIO`).
- **G4 (Partición exacta de líneas de pago):** las formas de pago del abono suman exactamente la deuda saldada y las del saldo a favor exactamente el sobrante.
- **G5 (Cero doble conteo en Cierre Diario):** solo suman en caja los `credito` sin `despacho_id` y con método monetario real; nunca devoluciones, excedentes ya contados en despachos, cruces ni consumos posteriores.
- **G6 (Huella única anti-doble-clic):** protege tanto el abono (`clave`) como su saldo a favor (`clave:favor`).
- **G7 (Protección al anular en pareja):** bloquea la anulación si el cliente ya gastó parte del saldo a favor generado (`CREDITO_PAREJA_YA_USADO`).
- **G8 (Auditoría 2.0):** acciones nuevas registradas en `auditoria_catalogo`, contexto de operador en cámaras automáticas y ocultamiento de dinero al rol `supervisor`.
