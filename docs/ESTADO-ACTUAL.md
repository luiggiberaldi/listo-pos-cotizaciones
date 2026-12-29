# Memoria Viva — Cómo funciona Construacero hoy

**Última actualización:** 2026-12-29 · **Última migración en producción:** `333` · **Diagramas visuales:** [OP-2026-126](operaciones/OP-2026-126_diagrama-flujos-y-auditoria.md) · **Mapa de roles:** [OP-2026-015](operaciones/OP-2026-015_mapa-de-negocio.md)

## En resumen

- Este archivo es la **foto actual del negocio** en 2 páginas. Sirve para que tú y cualquier IA sepan cómo funciona el sistema **hoy**, sin tener que leer más de 100 casos históricos.
- Si un cambio modifica una regla importante del negocio, se actualizan 2–3 líneas aquí en el mismo cambio (regla `OP-2026-127`).

---

## 1. Ventas, cotizaciones y despachos

- **Cotizaciones (`OP-2026-069`):** se guardan directo en el servidor con aviso honesto si hay fallo de red y reenvío seguro sin duplicados. Las cotizaciones sin movimiento vencen a los 30 días y se borran al año con respaldo.
- **Validación estricta (`OP-2026-124`):** una cotización solo pasa a "aceptada" después de validar que el despacho se creó bien; no se puede aprobar un despacho sin productos (salvo servicios/artículos externos); el botón "Reutilizar despacho" copia todos los datos correctamente.
- **Edición por vendedores (`OP-2026-070`) y COD en pendientes (`OP-2026-145`):** los vendedores pueden editar productos y cantidades de **sus** despachos que esperan aprobación (a precios de lista, sin tocar pagos). Mientras un despacho siga **pendiente** (sin cobrar), Administración/Jefe sí pueden ajustar o quitar el monto de Cobro a destino (COD); en aprobados/entregados el candado COD sigue intacto.
- **Llavero de permisos, precios personalizados y cotizar sin cliente (`OP-2026-139`, `OP-2026-140`, `OP-2026-141`, `OP-2026-142`):** los usuarios cuentan con permisos individuales editables (`usuarios.permisos`). **Jefe** y **Desarrollador** traen activas **de fábrica** la edición de precios (`editar_precios_cotizacion`) y cotizar sin cliente (`cotizar_sin_cliente`), ambas encendidas en `David TP` (antes `EMPRESA`, rol `vendedor_sin_comision`). Cotizar sin cliente permite referencia rápida opcional (o `"Cliente general"` en lista y PDF) y exige elegir o crear un cliente al pasar a Despacho, vinculándolo automáticamente.
- **Sesión y buscador (`OP-2026-035`, `OP-2026-072`, `OP-2026-080`):** sesión PIN dura 12 horas; el buscador entiende fracciones (`1/2`) y barras `/`; las vistas principales usan solo cuadrícula adaptada a celular.

## 2. Cuentas por Cobrar (CxC) y abonos

- **Abonos en un solo paso (`OP-2026-059`, `OP-2026-123`):** cada abono valida monto, evita doble clic, permite **pagos combinados** y maneja **sobrantes** (Saldo a Favor, Vuelto o Ajuste a deuda exacta) cuadrando el Cierre Diario sin doble conteo. Anular un movimiento lo anula en pareja con motivo y guarda copia en `cxc_movimientos_borrados`.
- **Pantalla "Por cobrar" simplificada (`OP-2026-114`, `OP-2026-120`):** abre en "Todas las deudas" con 3 números principales (Te deben · Vencido · Cobrado), semáforo único y lista ordenada por urgencia. Los recuadros de cuadre solo aparecen si algo no cuadra.
- **Actualización en vivo y ahorro de datos (`OP-2026-061`, `OP-2026-135`, `OP-2026-138`, `OP-2026-143`):** la deuda y el historial del cliente se refrescan solos parcheando en memoria sin re-descargar la lista completa (incluyendo despachos y abonos), las búsquedas de clientes filtran directo en Supabase (`soloIds=1`), el inventario solo se recarga cuando cambia el stock sin duplicar avisos (`broadcast`/WAL) y los selectores de transportistas piden solo las columnas necesarias.

## 3. Inventario, préstamos y devoluciones

- **Operaciones atómicas (`OP-2026-097`, `OP-2026-124`):** aprobar, devolver o anular un despacho aprobado ocurre en un solo paso "todo o nada" (no deja stock ni deuda a medias). Los ingresos por lote solo suman (nunca sobrescriben).
- **Mercancía donada y préstamos (`OP-2026-054`, `OP-2026-092`, `OP-2026-097`):** devolver mercancía donada reingresa stock pero **no da crédito**; los despachos 100 % préstamo no exigen método de pago; la función "Facturar préstamo" está oculta/apagada por defecto hasta decisión del dueño.
- **Aviso de stock (`OP-2026-087`):** todos los vendedores ven las unidades "por aprobar" en despachos pendientes.
- **Respaldo completo (`OP-2026-097`):** respalda y restaura las 26 tablas completas sin recorte de 1.000 filas.

## 4. Comisiones y sábados designados

- **Regla general (`OP-2026-032`, `OP-2026-142`):** los clientes del usuario de empresa sin comisión (`David TP`, antes `EMPRESA`, rol `vendedor_sin_comision`) no generan comisión. En cobro a destino (COD) con cliente ajeno, la comisión corresponde al dueño del cliente al cobrarse.
- **Pantalla "Mis ventas" (`OP-2026-131`):** muestra todo lo que genera comisión al vendedor (ventas propias, de otros vendedores a sus clientes, guardias de sábado y respeto a clientes reasignados) con tarjetas adaptadas a celular.
- **Sábados (`OP-2026-027`, `OP-2026-036`):** existe un calendario mensual para designar vendedores de sábado con anticipación usando hora de Venezuela.

## 5. Propiedad de clientes y Auditoría 2.0

- **Propiedad de clientes (`OP-2026-113`):** publicado en producción con migraciones `323`–`327`. **Etapa A encendida (2026-11-30):** reasignación atómica con comisiones y avisos de posibles duplicados. Etapas B y C pendientes de encendido gradual.
- **Cuarentena por documento con distinto prefijo (`OP-2026-137`):** si un vendedor registra un número de documento ya usado con otra letra (ej. `J-12345678-9` existiendo `V-12345678`), el cliente nace desactivado en cuarentena y avisa por push + campanita + contador rojo en el menú a **Administración y Jefe** (quienes deciden con confirmación: **Activar** o **Descartar**, notificando en vivo al vendedor). Administración también puede eliminar/reactivar clientes normales respetando los 3 candados de deuda e historial.
- **Auditoría 2.0 (`OP-2026-111`):** 17 tablas tienen cámara automática (`auditoria_cambios`), el servidor tiene Portero (`auditoria_peticiones`), catálogo único (`auditoria_catalogo`), sellos de integridad SHA-256 y candado anti-borrado (`AUDITORIA_INMUTABLE`). Los supervisores no ven precios ni dinero.

## 6. Documentos PDF y reportes

- **19 PDFs activos corregidos (`OP-2026-106`, `OP-2026-102`):** sin datos mezclados ni recortes de 1.000 filas, hora de Venezuela, Factura en Bolívares (`Bs`) por defecto con selector manual, y PDFs de Clientes/Personal optimizados para impresión blanco y negro.
- **Donaciones fuera del total vendido (`OP-2026-153`):** en todos los reportes de ventas (Administración, Vendedores, Ventas del día y Mis ventas) y sus PDFs, las donaciones (totales o parciales) se excluyen del monto final y de *Caja Real*, y se muestran en una línea informativa aparte para control.

## 7. Vigilantes y probadores automáticos

| Vigilante | Horario (VE) | Qué revisa |
|---|---|---|
| **Verificador diario en staging** (`OP-2026-103`, `OP-2026-122`) | 12:00 a. m. L–S | Lee ventas reales del día (solo lectura), las replica en staging, valida PDF y guarda reporte en `docs/operaciones/reportes-diarios/`. |
| **Probador nocturno completo** (`OP-2026-104`, `OP-2026-121`) | 1:00 a. m. diario | Ejecuta 133 pruebas de punta a punta en staging + batería completa + monitor de Kardex. |
| **Auditor de saldos, comisiones y salud** (`OP-2026-118`, `OP-2026-119`, `OP-2026-135`) | 2:00 a. m. diario | Verifica en producción (solo lectura) que saldos, comisiones, pagos de más, cadena de auditoría y salud de Supabase (Tiempo Real, API, BD, Auth) estén normales. |
| **Respaldo diario cifrado en la nube** (`OP-2026-136`) | 3:00 a. m. diario | Copia completa de la base de datos en solo lectura, cifrada con AES-256, verificada y retenida 14 días en GitHub Actions (funciona aunque la PC esté apagada). |
| **Informe semanal de velocidad** (`OP-2026-029`) | Lunes 9:00 a. m. | Mide tiempos de respuesta y errores semanales. |
| **Respaldo en Google Drive** (`OP-2026-028`) | Semanal | Copia externa de datos y código. |
