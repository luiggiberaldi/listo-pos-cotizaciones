# OP-2026-099 — TecnoHierro Vp C.a (#937762): abono de $380 USDT del 13-nov registrado en producción

**Fecha:** 2026-11-26 · **Producción:** aplicado el 2026-11-26 con orden del dueño · **Guion ejecutado:** [op099_tecnohierro_380_ejecutado.sql](OP-2026-099_scripts/op099_tecnohierro_380_ejecutado.sql)
**Antecedente:** [OP-2026-045](OP-2026-045_tecnohierro-abono-380.md) (búsqueda previa donde no existía el registro) y [OP-2026-060](OP-2026-060_pagos-no-registrados-propuesta.md) (mismo procedimiento seguro para pagos con fecha real sin alterar los reportes de hoy).

## En resumen

- **Hecho en producción el 2026-11-26.** Se anotó el abono de **$380,00 en USDT** de **TecnoHierro Vp C.a (`#937762`)** con su fecha real: **13 de noviembre de 2026** (12:00 p. m., hora Venezuela), aplicado al despacho **`DES-04100`** (que era el único despacho abierto en esa fecha).
- La deuda de **TecnoHierro Vp C.a** bajó exactamente **$380,00**: de **$2.174,97** a **$1.794,97**:
  - **`DES-04100`** (20-oct, vencido): bajó de **$434,40** a **$54,40** pendientes.
  - **`DES-04934`** (24-nov, vence 2-dic): sigue intacto en **$1.740,57**.
- **Los movimientos de hoy (26-nov) no cambiaron:** siguen exactamente los mismos 3 abonos ($2.101,83). El abono aparece en su fecha real (13-nov) y suma +$380,00 a los cobros en dinero (USDT) de noviembre.
- La deuda total de la empresa bajó de **$79.732,03** a **$79.352,03** (Zona de Clientes: de **$79.220,03** a **$78.840,03**). Los saldos a favor ($675,41) y las comisiones no cambiaron (vendedor `EMPRESA`, 0 comisiones en estos despachos).

## Comprobación antes y después (verificado en vivo en producción)

| Concepto | Antes | Después |
|---|---:|---:|
| Deuda de **TecnoHierro Vp C.a** (`#937762`) | $2.174,97 | **$1.794,97** (−$380,00) |
| Resto pendiente del despacho **`DES-04100`** | $434,40 | **$54,40** (−$380,00) |
| Resto pendiente del despacho **`DES-04934`** | $1.740,57 | **$1.740,57** (sin cambio) |
| Saldo a favor de TecnoHierro | $0,00 | **$0,00** (sin cambio) |
| Deuda total general (20 deudores = 19 clientes + 1 personal) | $79.732,03 | **$79.352,03** (−$380,00) |
| Deuda Zona de Clientes (19 clientes) | $79.220,03 | **$78.840,03** (−$380,00) |
| Saldo a favor global | $675,41 | **$675,41** (sin cambio) |
| Abonos con fecha de hoy (26-nov) | 3 ($2.101,83) | **3 ($2.101,83)** (sin cambio) |
| Abonos con fecha 13-nov | 4 ($257,45) | **5 ($637,45)** (+$380,00) |
| Cobros en dinero de TecnoHierro en noviembre | $1.000,00 | **$1.380,00** (+$380,00) |

## Detalles de seguridad y auditoría

- Se ejecutó en un solo paso "todo o nada": antes de escribir comprobó que la deuda siguiera en $2.174,97 y que no hubiera ya un abono de $380 del 13-nov; al terminar comprobó que la deuda quedara exacta en $1.794,97.
- Quedó registrada la anotación en `auditoria` como `CORRECCION_PAGO_NO_REGISTRADO` a nombre de `ADMINISTRADOR` y autorizado por el dueño.
- **Cómo deshacerlo:** anular desde la ficha de TecnoHierro el abono de $380 del 13-nov (`corrección OP-2026-099`), escribiendo el motivo. La deuda volverá sola a $2.174,97 y el movimiento anulado quedará guardado en el archivo de borrados.
- **Pantallas abiertas:** si ya tenías la app abierta en Clientes o Reportes, recarga la página (F5) para ver de inmediato los $1.794,97.
