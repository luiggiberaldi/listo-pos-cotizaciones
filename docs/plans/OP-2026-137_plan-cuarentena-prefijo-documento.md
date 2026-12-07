# Plan OP-2026-137 — Cuarentena de clientes con mismo número de documento y distinto prefijo

**Número asignado:** `OP-2026-137` · **Fecha:** 2026-12-07 · **Informe de ejecución:** [OP-2026-137_cuarentena-prefijo-documento.md](../operaciones/OP-2026-137_cuarentena-prefijo-documento.md)

## En resumen

Hoy el sistema bloquea un RIF o cédula repetido **solo si tiene la misma letra** (`V` con `V`, `J` con `J`). Si alguien registra `J-12345678` cuando ya existe `V-12345678`, pasa sin freno.

Con este cambio:
1. **Si lo crea un vendedor (u otro rol):** el cliente se guarda **desactivado** en una "sala de espera" (cuarentena), no puede recibir cotizaciones ni despachos, y el sistema envía una **notificación al celular/PC** a **Administración y Jefe** además de mostrarlo en una bandeja visible en la pantalla de **Clientes**.
2. **Si lo crea Administración o Jefe:** el sistema muestra un **aviso amarillo** advirtiendo la coincidencia; si confirman, se crea **activo de una vez** (sin cuarentena).
3. **Al revisar en la bandeja (solo Administración y Jefe):** ven ambos clientes **lado a lado** y eligen entre **2 botones**: **Activar (no es duplicado)** o **Descartar el nuevo (sí es duplicado)**. Al decidir, el vendedor recibe un aviso automático.

## Reglas acordadas

- **Coincidencia:** mismo número de documento (solo dígitos, sin ceros a la izquierda, mínimo 6 dígitos), distinta letra inicial (`V`, `J`, `E`, `G`, `P`, `C`), incluyendo diferencia de dígito verificador.
- **Excepciones:** se ignoran clientes de tipo `personal` y documentos en `clientes_valores_relleno` (o números repetitivos como `00000000`).
- **Roles con acceso a la bandeja y notificaciones:** solo `administracion` y `jefe`.
- **Opciones de decisión:** solo 2 (**Activar** o **Descartar el nuevo**).
- **Guardarraíles:**
  - Nadie puede reactivar un cliente en cuarentena usando el botón normal de "Activar" (`403`).
  - Al descartar, el servidor verifica que el cliente no tenga deuda, cotizaciones ni despachos.
  - Auditoría 2.0 registra `APROBAR_CLIENTE_CUARENTENA`, `DESCARTAR_CLIENTE_CUARENTENA` y el detalle en `CREAR_CLIENTE`.
  - Si `CLIENTES_ANTIDUPLICADO_MODO` se apaga (`"apagado"`), la cuarentena también se apaga al instante sin tocar la base de datos.
