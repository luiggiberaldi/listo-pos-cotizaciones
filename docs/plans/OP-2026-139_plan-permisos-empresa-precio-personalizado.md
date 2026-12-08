# Plan OP-2026-139 — Llavero de permisos en `EMPRESA` y precios personalizados

**Número asignado:** `OP-2026-139` · **Fecha:** 2026-12-07 · **Informe de ejecución:** [OP-2026-139_permisos-empresa-precio-personalizado.md](../operaciones/OP-2026-139_permisos-empresa-precio-personalizado.md)

## En resumen

En lugar de crear un rol nuevo rígido que habría que mantener en más de 30 pantallas, se agrega un **llavero flexible de permisos** (`permisos JSONB`) en `usuarios`, manteniendo al usuario `EMPRESA` con rol `vendedor_sin_comision` (cero comisiones) y encendiendo `editar_precios_cotizacion = true`:

1. **Cotizaciones y Venta rápida:** botón **`Otro` / `Otro precio`** junto a P1/P2/P3 en la cesta, etiqueta **`Personalizado`** y aviso amarillo automático si queda por debajo del costo (verificado en el servidor sin exponer `costo_usd` a vendedores).
2. **Pasar a Despacho y confirmar Venta rápida:** recuadro amarillo listando cada producto con precio personalizado (*Lista → Personalizado*) y casilla de confirmación obligatoria; al confirmar se conserva el precio exacto.
3. **Despachos:** etiqueta **`Precio personalizado`** visible para Administración y Jefe.
4. **Usuarios:** casilla editable **"Puede editar precios en cotizaciones y venta rápida"** para encender/apagar el permiso en cualquier usuario.
