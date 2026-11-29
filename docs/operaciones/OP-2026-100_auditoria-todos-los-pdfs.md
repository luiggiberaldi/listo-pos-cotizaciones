# OP-2026-100 — Auditoría completa de todos los PDF del sistema (información antigua o errónea)

**Fecha:** 2026-11-26 · **Tipo:** auditoría de código (solo lectura; no se modificó nada en producción ni en código) · **Estado:** diagnóstico terminado; pendiente de decidir qué bloques se corrigen primero.

## En resumen

- **Se auditaron los 19 PDF activos del sistema** (documentos operativos, reportes financieros y catálogos), más 4 archivos antiguos sin uso confirmado.
- **Resultado:** **solo 2 de 19 PDF** (*Mis Ventas* y *Ventas del día*) están bien protegidos contra datos viejos y recortes. En el resto hay **12 fallas críticas** y **14 fallas altas** que hoy pueden hacer que un PDF salga con **información antigua, mezclada, recortada o equivocada**.
- **Los 4 problemas más urgentes (afectan dinero o documentos entregados a clientes):**
  1. **Lista de Precios en "Dólar BCV" (Crítico):** Al elegir Dólar BCV, el PDF pone títulos `PRECIO DETAL BCV / MAYOR BCV`, pero imprime los **precios en USDT sin convertir** (regalando toda la diferencia de tasa). Además, a Jefes/Supervisores/Admin les imprime productos **desactivados**.
  2. **Mezcla de datos nuevos con viejos — mismo fallo del despacho #4567 (Crítico):** sigue ocurriendo en **4 pantallas**:
     - **Despachos:** si otro equipo registra una devolución parcial o intercambio y tú imprimes sin recargar, la Orden de Despacho mezcla **productos viejos (sin devolver) con el total nuevo (rebajado)**; y si quitan o cambian el "cliente de factura", sale el cliente viejo.
     - **Cotizaciones (desde la tarjeta):** re-lee artículos nuevos y los pega al **subtotal, total, flete, corte y notas viejos**.
     - **Órdenes de Compra:** en la lista mezcla artículos nuevos con proveedor/totales viejos; en el detalle permite descargar la tabla **vacía** mientras carga.
     - **Reporte de Flota / Transportistas:** dentro del **mismo PDF**, la Tabla 1 viene de memoria vieja (2 min) e incluye despachos *por aprobar*, mientras el resto del PDF viene fresco y los excluye.
  3. **Reportes con datos del período ANTERIOR bajo el título del período nuevo (Crítico):** en **Ventas**, **Vendedores**, **Artículos Externos** (y parcialmente **CxC** por teclado), al cambiar de fecha los botones Imprimir/Descargar no se bloquean mientras carga: si haces clic en esos segundos, el PDF dice "Mes pasado" arriba pero imprime las ventas de "Hoy".
  4. **PDFs incompletos o con errores de cálculo graves (Crítico):**
     - **Venta Rápida (al terminar una venta):** el PDF del cartel de éxito omite el **costo de corte** (la Nota de Entrega sale por menos de lo cobrado), la **dirección de envío alternativa**, la **referencia** y la marca de **préstamo**.
     - **Base de Datos de Transportistas:** solo imprime los **12 choferes de la página visible** (y dice "Total: 12"), y los choferes de flota propia salen **sin camión, placas ni capacidad**.
     - **Comisiones:** todos los botones cortan en **1.000 filas** sin avisar, los ajustes manuales no se limpian al cambiar de semana, y "Solo Internos / Externos" sale titulado como "General".
     - **Reporte de Ventas ("Solo Internos / Externos"):** mete la CxC y devoluciones de toda la empresa en un reporte filtrado (puede dejar la "Caja Real" en negativo).
     - **Reporte de Vendedores:** de noche (8:00 p. m.–11:59 p. m. hora Venezuela), "Hoy" pide la fecha de **mañana** (sale en 0); además **borra el signo menos (`-`)** cuando un vendedor cae en ventas.
     - **Reporte de CxC:** en el detalle calcula "Vencido hace X días" contra **hoy** en vez de la fecha del reporte, y le faltan el período en el encabezado y los clientes que pagaron todo en el rango.

---

## 1. Semáforo de los 19 PDF activos

| # | PDF | Riesgo de datos antiguos | Riesgo de datos erróneos / recortados | Nivel |
|---:|---|---|---|---|
| 1 | **Lista de Precios** | Alto (precios/stock/tasa sin refrescar) | **Crítico** ("Dólar BCV" imprime USDT; incluye inactivos) | 🔴 Crítico |
| 2 | **Despachos (Nota, Orden, Guía, Factura)** | **Crítico** (devoluciones nuevas ignoradas; cliente viejo) | **Crítico** (Venta Rápida omite corte, dirección envío, ref., préstamo; descuadre en `personal` + préstamo) | 🔴 Crítico |
| 3 | **Cotizaciones** | **Crítico** (tarjeta mezcla ítems nuevos + cabecera vieja) | **Crítico** (crash offline `descuento_usd`; etiqueta BCV/Bs falsa si falla tasa) | 🔴 Crítico |
| 4 | **Órdenes de Compra** | **Crítico** (lista mezcla ítems nuevos + cabecera vieja; modal en caché 10 min) | **Alto** (modal descarga vacío si está cargando; `ATENCIÓN A:` imprime empleado y no proveedor) | 🔴 Crítico |
| 5 | **Reporte de Ventas** | **Crítico** (exporta período anterior mientras carga; caché 5 min) | **Crítico** (CxC sin filtrar en Internos/Externos; Caja Real distinta a pantalla; devoluciones sin restar) | 🔴 Crítico |
| 6 | **Reporte de Comisiones** | Alto (`ajustesManuales` persiste al cambiar semana; `vendedorInfo` viejo) | **Crítico** (corta silenciosamente en **1.000 filas** en los 5 botones; roles admin incluidos; `_tipoVendedor` ignorado) | 🔴 Crítico |
| 7 | **Reporte de CxC / Crédito** | Alto (caché 3 min; botón accesible por teclado mientras cambia rango) | **Crítico** (días vencidos contra hoy en períodos pasados; faltan KPIs de período, rango y clientes que pagaron) | 🔴 Crítico |
| 8 | **Reporte de Vendedores** | **Crítico** (exporta período anterior mientras carga; caché 5 min) | **Crítico** (8 p. m.–12 a. m. VE consulta mañana; borra signo `-` en caídas; ignora descuentos en Top Productos) | 🔴 Crítico |
| 9 | **Artículos Externos** | **Crítico** (exporta período anterior mientras carga; caché 5 min) | **Alto** (corta en **1.000 filas**; no indica si estaba filtrado por un asesor) | 🔴 Crítico |
| 10 | **Reporte de Flota / Transportistas** | **Crítico** (Tabla 1 viene cacheada 2 min y el resto fresco) | **Crítico** (Tabla 1 incluye `pendiente` y el resto los excluye; detalle corta en 1.000 viajes; peso se omite en silencio si falla) | 🔴 Crítico |
| 11 | **Base de Datos de Transportistas** | Alto (caché 10 min sin actualización automática; guardado reciente puede vaciar caché) | **Crítico** (solo exporta los **12 choferes de la página actual**; flota propia sale sin camión ni placas) | 🔴 Crítico |
| 12 | **Clientes y Personal** | Alto (caché 5 min sin refresco; Jefe arranca en "Mis datos" y exporta solo los suyos sin avisar) | **Alto** (Personal guarda como `Base_de_Datos_Clientes`; nombre largo pisa columna en Personal; UTC en archivo) | 🟠 Alto |
| 13 | **Plantillas en blanco (Nota y Orden)** | OK (sin datos) | Medio (el menú que las abre hoy está desconectado de la pantalla; aviso viejo "no se aceptan devoluciones") | 🟡 Medio |
| 14 | **Ventas del día (sábado)** | OK (protegido contra cambio de fecha; caché corta 30 s) | Medio (Cobro a destino ya pagado sigue saliendo "por cobrar"; tasa manual no se limpia al cambiar fecha) | 🟡 Medio |
| 15 | **Mis Ventas** | OK (protegido contra cambio de período; paginado completo) | Bajo (búsqueda de pantalla no filtra el PDF; detalle visual al cambiar de página) | 🟢 Bien |

*(Nota: los 4 formatos de despacho —Nota de Entrega, Orden de Despacho, Guía y Factura— se agrupan en la fila 2; los 2 de clientes/personal en la 12; y las 2 plantillas en la 13, completando los 19 PDF activos. Además se confirmaron **4 archivos de PDF muertos** que ninguna pantalla usa: `inventarioPDF.js`, `despachoReportePDF.js`, `liquidacionPDF.js` y `pipelinePDF.js`, más copias viejas en `src/services/pdf/backup/`.)*

---

## 2. Detalle por grupo (explicado en claro)

### Grupo A — Documentos que se entregan a clientes, choferes o proveedores

1. **Despachos (Nota de Entrega, Orden de Despacho, Guía y Factura)**
   - **Devoluciones omitidas en `DespachoCard`:** Al imprimir, el programa pide la cabecera nueva y los artículos al mismo tiempo, pero para decidir si busca devoluciones mira la tarjeta vieja en pantalla. Si otro usuario registró una devolución o intercambio, el PDF se imprime **sin descontar la devolución**, mientras la Orden de Despacho sí baja el total (descuadre igual al caso #4567).
   - **Cliente de factura congelado:** Si se cambia o quita el "cliente de factura" desde otro equipo, el PDF sigue imprimiendo la empresa anterior; tampoco refresca cambios hechos a la ficha del cliente (RIF, dirección o teléfono).
   - **Venta Rápida (cartel de venta exitosa):** Si imprimes justo al crear la venta rápida, ese PDF se arma con datos en memoria y **se come el corte**, ignora la **dirección de envío alternativa**, omite la **referencia de pago** y no marca los **préstamos**. Si estás sin internet, el cartel se abre roto (`VR-UNDEFINED`).
   - **Personal con préstamo:** Si un empleado (`personal`) lleva compra + préstamo en el mismo despacho, el SubTotal sale menor al Total y el descuento personal en $0.
   - **Tasa manual de Logística en modo BCV:** La cajita "Tasa PDF" en pantalla no tiene efecto cuando la moneda es "Dólar BCV".
   - **Solapamiento en despachos de 15–20 líneas:** Las últimas filas pueden chocar con el bloque de totales/notas al final de la hoja.

2. **Cotizaciones**
   - **Mismo fallo del despacho #4567:** Desde la tarjeta de cotización (`CotizacionCard`), el sistema busca en la base los productos actualizados, pero usa el subtotal, total, flete, corte, notas y estado que estaban guardados en la tarjeta. Si otro vendedor editó o anuló la cotización, el PDF sale mezclado.
   - **Sin internet (`CotizacionBuilder`):** Intentar imprimir o mandar por WhatsApp una cotización creada offline falla siempre por un nombre mal escrito en el código (`descuento_usd` en lugar de `descuentoUsd`).
   - **Si falla la tasa del día:** El encabezado sigue diciendo `PRECIO BCV` o `PRECIO Bs`, pero los montos salen en dólares USDT.

3. **Órdenes de Compra**
   - **Desde la lista:** Mezcla productos actualizados de la base con cabecera vieja (proveedor, totales, notas y estado).
   - **Desde el modal de detalle:** Usa datos guardados de hasta 10 minutos sin refrescar, y si haces clic en Descargar antes de que terminen de cargar los productos, genera un PDF con **tabla vacía pero con el Total lleno**.
   - **Datos en la hoja:** Donde dice `ATENCIÓN A:` imprime el nombre del empleado interno en lugar del contacto del proveedor, y el pie de página siempre sale sin teléfono ni correo del negocio.

### Grupo B — Reportes financieros y de ventas

4. **Reporte de Ventas**
   - **Datos del período anterior:** Los botones de PDF no se bloquean mientras cambia el período; puedes descargar el PDF con título de "Mes pasado" y ventas de "Hoy".
   - **"Solo Internos" / "Solo Externos":** Pasa la deuda CxC y las devoluciones de **toda la empresa** sin filtrar (dejando la "Caja Real" incluso en negativo) y no resta devoluciones de las formas de pago.
   - **Pantalla vs PDF en "Caja Real":** La pantalla resta todo el crédito otorgado en el período, el PDF resta lo que queda pendiente hoy; además `Saldo a Favor` no se resta en ninguno de los dos por un problema de mayúsculas (`Saldo a Favor` vs `Saldo a favor`).
   - **Bloque CxC del PDF (`useResumenCxC`):** Usa fecha mundial (UTC), desplazando cobros nocturnos al día siguiente.

5. **Reporte de Comisiones**
   - **Recorte silencioso en 1.000 filas:** Los 5 botones de PDF piden solo `página 1 de 1.000` (en pantalla ya se arregló para paginar todo). Con períodos largos (>1.000 filas), el PDF saldrá más bajo que la pantalla sin avisar.
   - **Ajustes manuales pegados:** Los montos escritos en "Comisión CxC" y "Descuento Carro" **no se borran al cambiar de semana** y se cuelan en el PDF del período anterior.
   - **Diferencias con pantalla:** No excluye roles administrativos/soporte si tuvieran filas; "Solo Internos / Externos" sale titulado como "General"; y si una comisión tiene monto en cabilla/otros pero ningún producto coincide con la categoría actual, ese monto desaparece del PDF Detallado.

6. **Reporte de CxC / Crédito**
   - **Vencimientos falsos en períodos pasados:** En el detalle de facturas calcula "Vencido hace X días" contra **hoy** en vez de contra la fecha de corte del reporte (contradiciendo el cuadro de arriba del mismo PDF).
   - **Faltan datos de la pantalla:** No muestra el rango de fechas en el título, ni el bloque "Saldo inicial + cargos − abonos = cierre", ni el cuadre, ni los clientes que saldaron su deuda durante el período, ni la fila de total en la tabla de cobranza.
   - **Botones accesibles con teclado** durante el cambio de período (pueden bajar datos del período anterior) y caché de 3 min sin refrescar.

7. **Reporte de Vendedores**
   - **Fallo nocturno (8:00 p. m.–11:59 p. m. Venezuela):** El selector calcula las fechas en hora mundial (UTC), así que "Hoy" de noche pide los datos de **mañana** y sale vacío.
   - **Datos del período anterior:** El botón "Exportar Reporte" no se bloquea al cambiar de período.
   - **Signo negativo perdido:** Si un vendedor bajó `-30,5 %`, el PDF imprime `30,5 %` (sin el signo menos).
   - **Otros:** Top Productos ignora descuentos por artículo; el historial se recorta a 10 despachos sin avisar; la caja de Cotizaciones choca visualmente con Top Clientes.

8. **Artículos Externos**
   - **Datos del período anterior:** Botones sin bloquear al cambiar de período.
   - **Recorte en 1.000 filas:** La consulta no pagina.
   - **Filtros invisibles:** Si filtraste por un solo vendedor, el PDF no dice en el título que está filtrado y omite la columna de Código.

9. **Mis Ventas y Ventas del día (los mejor construidos)**
   - Ambos bloquean botones al cambiar período, paginan completo y usan hora de Venezuela.
   - En **Ventas del día**: un *Cobro a destino* que ya se pagó ese mismo día sigue sumando como "Por cobrar al entregar", y la tasa manual no se limpia al cambiar de fecha.

### Grupo C — Catálogos, Lista de Precios, Flota y utilidades comunes

10. **Lista de Precios**
    - **Fallo crítico en Dólar BCV:** Al seleccionar moneda "Dólar BCV", el PDF rotula las columnas como `PRECIO DETAL BCV` / `PRECIO MAYOR BCV` pero imprime **precios en USDT sin convertir**.
    - **Productos desactivados visibles:** Para Jefes, Supervisores y Administración, imprime productos desactivados si tienen stock (o todos si se desmarca "Solo con stock").
    - **Datos/tasa en caché:** No refresca precios ni tasa antes de generar; si recién abriste la app puede usar la tasa guardada en el navegador.
    - **Categorías cruzadas:** Un filtro de categoría en el modal puede chocar con la reclasificación automática interna del PDF (ej. un tornillo para lámina).

11. **Base de Datos de Transportistas**
    - **Solo exporta 12 choferes (la página actual):** Si tienes varias páginas de choferes, el PDF solo saca los 12 que estás viendo y pone "Total: 12".
    - **Flota propia incompleta:** Los choferes locales salen sin camión, placas ni capacidad (porque esos datos vienen de la tabla de vehículos y no se cruzan antes de armar el PDF).
    - **Caché de 10 min** sin actualización automática; además, al guardar o editar un chofer, un error temporal puede vaciar la lista en memoria y sacar un PDF con 0 choferes.

12. **Reporte de Flota / Transportistas**
    - **Contradicción interna en el mismo PDF:** La Tabla 1 ("Fletes por chofer local") lee datos guardados hasta 2 min e incluye despachos *por aprobar*, mientras el Resumen y los Cuadros 1 y 2 leen datos frescos y solo cuentan *aprobados/entregados*.
    - **Cortes silenciosos:** El detalle viaje por viaje se corta en 1.000 filas, y si falla la carga de peso, el PDF sale sin columnas de peso y sin avisar.

13. **Clientes y Personal**
    - **Trampa de "Mis datos":** Si un Jefe descarga el PDF de Clientes sin cambiar el interruptor a "Todos", el documento dice "Base de Datos de Clientes" pero solo trae los suyos, sin aclarar el filtro.
    - **Nombre de archivo y columnas:** Personal descarga como `Base_de_Datos_Clientes_...`; nombres largos en Personal pisan la columna de Cargo; caché de 5 min sin refresco.

14. **Fallo común a casi todos los PDF (hora mundial UTC)**
    - Al guardar archivos (`toISOString().slice(0, 10)`), **entre 8:00 p. m. y 11:59 p. m. hora Venezuela**, el nombre del PDF sale con la **fecha de mañana** en Cotizaciones, Despachos, Órdenes de Compra, Lista de Precios, Clientes, Transportistas, Comisiones y CxC.
    - La función compartida `fmtFecha` (`pdfShared.js`) tampoco fija la zona horaria de Venezuela (`America/Caracas`), así que si alguien abre la app desde otro huso horario, las fechas nocturnas saltan 1 día.

---

## 3. Referencia técnica de ubicación (para el plan de corrección)

| Prioridad | Archivos clave y líneas exactas |
|---|---|
| **P0 — Dinero / Clientes** | `ListaPreciosModal.jsx:70-89` + `listaPreciosPDF.js:750-763,873-886,964-977` (BCV sin `factorBcv`); `InventarioView.jsx:110,582` (inactivos); `DespachoCard.jsx:491-510` + `despachoItemsService.js:33,38-47` + `despachoPdfDatos.js:12-34` (devoluciones y `cliente_factura`); `VentaRapidaView.jsx:108-162,904-927` (`corte_usd`, dirección envío, ref., `es_prestamo`, offline); `CotizacionCard.jsx:94-183` + `CotizacionBuilder.jsx:1018` (`descuento_usd`); `OrdenCompraView.jsx:178-195,321-324,1040-1049`. |
| **P1 — Reportes con datos viejos o recortados** | `ReportesView.jsx:523-658,714-767,1053,1156-1293,1405-1480,1930-2073,2678-2695`; `ComisionesView.jsx:736-859`; `ModalDetalleVendedor.jsx:139-171`; `ReporteVendedoresView.jsx:16,359-393`; `reporteVendedoresPDF.js:460-467`; `cxcPDF.js:80,84,114,401-416,597`; `useReporteExternos.js:9-15`; `TransportistasView.jsx:447-482`; `TabTransportistas.jsx:57-83` + `api/handlers/transportistas.js:127`. |
| **P2 — Consistencia, fechas VE y limpieza** | `pdfShared.js:45-65,82-94,287,408`; `clientesPDF.js:69-89,153-188`; `ventasDia.js:115-124` + `TabVentasDia.jsx:70,90`; `comisionesGeneradasPDF.js:329,703,726`; `ordenCompraPDF.js:221,460-471`; retiro de 4 PDF muertos (`inventarioPDF.js`, `despachoReportePDF.js`, `liquidacionPDF.js`, `pipelinePDF.js`) y `src/services/pdf/backup/`. |

---

## 4. Qué se propone (plan sugerido por fases en staging)

Si decides corregirlo, lo más seguro es hacerlo en **3 fases ordenadas** (siempre probando en staging antes de tocar producción):

- **Fase 1 (Urgente — lo que ve el cliente y afecta cobros):** Lista de Precios (Dólar BCV + quitar inactivos + refrescar tasa/precios), Despachos (devoluciones + cliente fresco + Venta Rápida completa), Cotizaciones (re-leer cabecera + arreglo offline) y Órdenes de Compra (re-leer cabecera + bloquear descarga mientras carga).
- **Fase 2 (Reportes sin datos viejos ni recortes):** Bloquear botones de PDF mientras cambia el período en todos los reportes; paginar completo en Comisiones y Artículos Externos; arreglar Transportistas (exportar todos los choferes + camiones de flota propia + cuadrar Tabla 1 de Flota); arreglar Ventas (Internos/Externos + Caja Real), Vendedores (hora VE + signo `-`) y CxC (días al corte + resumen del período).
- **Fase 3 (Higiene y fechas Venezuela):** Unificar hora `America/Caracas` en todos los nombres de archivo y en `fmtFecha`, corregir nombre de archivo de Personal y retirar los 4 PDF muertos.
