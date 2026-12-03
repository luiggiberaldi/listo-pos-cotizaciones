# Registro maestro de casos — construacero

**Para qué sirve:** es el índice rápido de todo lo que se ha hecho, arreglado o revisado en el sistema. Cada caso tiene un número fijo (`OP-2026-NNN`) para encontrarlo y citarlo en conversaciones.

## En resumen

- **Regla de índice liviano (OP-2026-127):** cada fila resume el caso en **1–2 líneas**; el detalle completo vive dentro de cada documento.
- Para ver cómo funciona el sistema **hoy**, consulta la [Memoria Viva (`ESTADO-ACTUAL.md`)](../ESTADO-ACTUAL.md) y los [diagramas de flujos](OP-2026-126_diagrama-flujos-y-auditoria.md).
- Las fallas del programa están en el [registro de fallas del código](REGISTRO-FALLAS-CODIGO.md).
- Los documentos antiguos de octubre de 2026 están en [archivo-2026-10/](archivo-2026-10/).

## Cómo se nombra un documento nuevo

`OP-AAAA-NNN_tema-corto.md`, por ejemplo `OP-2026-128_ajuste-reporte.md` (minúsculas, guiones, sin tildes).

## Casos numerados

| Nº | Fecha | Tema | Estado | Solicitud / commit | Documento |
|---|---|---|---|---|---|
| OP-2026-001 | 2026-11-05 | Deudas por vencer: revisión y plan de arreglo | Ver documento | — | [auditoria-deudas-por-vencer-20261105.md](auditoria-deudas-por-vencer-20261105.md) · [plan](../plans/2026-11-05-plan-fix-deudas-por-vencer.md) |
| OP-2026-002 | 2026-11-05 | Aviso de cobranza | Ver documento | — | [aviso-cobranza-20261105.md](aviso-cobranza-20261105.md) |
| OP-2026-003 | 2026-11-05 | Buzón e intercomunicador: auditoría | Ver documento | — | [auditoria-buzon-e-intercomunicador-20261105.md](auditoria-buzon-e-intercomunicador-20261105.md) |
| OP-2026-004 | 2026-11-05 | Devoluciones: auditoría | Pausado (falta confirmación de Administración) | — | [auditoria-devoluciones-20261105.md](auditoria-devoluciones-20261105.md) |
| OP-2026-005 | 2026-11-05 | Mis ventas en staging | Ver documento | — | [mis-ventas-staging-20261105.md](mis-ventas-staging-20261105.md) |
| OP-2026-006 | 2026-11-05 | PDF más livianos | Publicado | #28 | [pdf-livianos-20261105.md](pdf-livianos-20261105.md) |
| OP-2026-007 | 2026-11-06 | Auditoría de reportes: exactitud y velocidad | Publicado (fases 1–2); fase 3 opcional | #26, #27, #28 | [auditoria-reportes-20261106.md](auditoria-reportes-20261106.md) |
| OP-2026-008 | 2026-11-06 | Auditoría de PDF de comisiones | Ver documento | — | [auditoria-pdf-comisiones-20261106.md](auditoria-pdf-comisiones-20261106.md) |
| OP-2026-009 | 2026-11-06 | Error de permisos en Auditoría por despacho | Publicado 2026-11-07 | #31 (`cf9fb263`) | [error-auditoria-usuarios-20261106.md](error-auditoria-usuarios-20261106.md) |
| OP-2026-010 | 2026-11-06 | Plan de optimización de velocidad | Guardado en git (`a7a23ddf`) | — | [plan-optimizacion-velocidad-20261106.md](plan-optimizacion-velocidad-20261106.md) |
| OP-2026-011 | 2026-11-06 | Fecha de vencimiento en despachos a crédito | Publicado 2026-11-07 | #29 (`ce3a0cc7`) | [plan](../plans/2026-11-06-plan-vencimiento-en-despachos.md) |
| OP-2026-012 | 2026-11-07 | Despacho #4567: montos distintos en PDF y arreglo | Publicado | #30 (`516825af`) | [caso-despacho-4567-y-arreglo-pdf-20261107.md](caso-despacho-4567-y-arreglo-pdf-20261107.md) |
| OP-2026-013 | 2026-11-07 | Etapa 2 de velocidad: clientes y verificación paralela | Publicado | #35, #36, #37 | [etapa2-velocidad-20261107.md](etapa2-velocidad-20261107.md) |
| OP-2026-014 | 2026-11-07 | Auditoría de salud de Supabase (solo lectura) | Revisión terminada (documento perdido el 7-nov) | — | — |
| OP-2026-015 | 2026-11-07 | Mapa del negocio, README y ley de documentación | Publicado | — | [OP-2026-015_mapa-de-negocio.md](OP-2026-015_mapa-de-negocio.md) · [README.md](../../README.md) |
| OP-2026-016 | 2026-11-07 | Reporte de ventas del sábado (solo Logística) | Publicado 2026-11-07 | #39 (`d6dcae86`) | [plan](../plans/OP-2026-016_reporte-ventas-sabado.md) |
| OP-2026-017 | 2026-11-07 | Aviso de devoluciones en una sola línea (PDF) | Publicado 2026-11-07 | #39, #41 | [OP-2026-017_aviso-devoluciones-una-linea.md](OP-2026-017_aviso-devoluciones-una-linea.md) |
| OP-2026-018 | 2026-11-07 | Aviso "Hay una versión nueva" adaptado al celular | Publicado 2026-11-07 | #42 (`133140d3`) | [OP-2026-018_aviso-version-nueva-responsivo.md](OP-2026-018_aviso-version-nueva-responsivo.md) |
| OP-2026-019 | 2026-11-07 | Quitar línea de conteos en reporte "Ventas del día" | Publicado 2026-11-07 | #46 (`358bb324`) | [OP-2026-019_quitar-linea-conteos.md](OP-2026-019_quitar-linea-conteos.md) |
| OP-2026-020 | 2026-11-10 | Auditoría de velocidad de punta a punta | Revisión terminada (bajo riesgo aplicado en OP-021) | — | [OP-2026-020_auditoria-velocidad-e2e.md](OP-2026-020_auditoria-velocidad-e2e.md) |
| OP-2026-021 | 2026-11-10 | Velocidad: 4 mejoras de bajo riesgo y smart placement | Publicado 2026-11-10 | #48 (`0485e0fc`) | [OP-2026-021_velocidad-cambios-bajo-riesgo.md](OP-2026-021_velocidad-cambios-bajo-riesgo.md) |
| OP-2026-022 | 2026-11-10 | PDF de transportistas con encabezado/pie estándar | Publicado 2026-11-10 | #50 (`489251d5`) | [OP-2026-022_pdf-transportistas-encabezado.md](OP-2026-022_pdf-transportistas-encabezado.md) |
| OP-2026-023 | 2026-11-10 | Auditoría de errores y fallos de punta a punta | Revisión terminada (re-auditado en OP-112) | — | [OP-2026-023_auditoria-errores-e2e.md](OP-2026-023_auditoria-errores-e2e.md) |
| OP-2026-024 | 2026-11-10 | PDF: textos largos sin recorte (Externos/Transportistas) | Publicado 2026-11-10 | #52 (`e78d8f6f`) | [OP-2026-024_pdf-sin-recortes.md](OP-2026-024_pdf-sin-recortes.md) |
| OP-2026-025 | 2026-11-10 | Búsquedas de Despachos y Cotizaciones sin recortes | Publicado 2026-11-25 | #79 (`eb73df7b`) | [OP-2026-025_busqueda-sin-limites.md](OP-2026-025_busqueda-sin-limites.md) |
| OP-2026-026 | 2026-11-14 | Sábado sin designado (Edgar): 11 comisiones recalculadas | Aplicado y publicado 2026-11-14 | #54 (`ff999c2f`) | [OP-2026-026_designado-sabado-olvidado.md](OP-2026-026_designado-sabado-olvidado.md) |
| OP-2026-027 | 2026-11-14 | Comisiones: ventana de designar y fecha UTC | Publicado 2026-11-14 | #56 (`b425e7ad`) | [OP-2026-027_ventana-recortada-y-fecha-utc.md](OP-2026-027_ventana-recortada-y-fecha-utc.md) |
| OP-2026-028 | 2026-11-15 | Respaldo semanal automático en Google Drive | Activo (scripts fuera de git) | — | [OP-2026-028_respaldo-en-google-drive.md](OP-2026-028_respaldo-en-google-drive.md) |
| OP-2026-029 | 2026-11-15 | Informe semanal automático de velocidad (lunes 9 a. m.) | Activo ([primer informe](velocidad-semanal/2026-11-16_velocidad.md)) | — | [OP-2026-029_informe-semanal-velocidad.md](OP-2026-029_informe-semanal-velocidad.md) |
| OP-2026-030 | 2026-11-17 | Auditoría creación de usuarios + 3 arreglos en staging | En staging (1 hallazgo serio abierto) | — | [OP-2026-030_auditoria-creacion-usuarios.md](OP-2026-030_auditoria-creacion-usuarios.md) |
| OP-2026-031 | 2026-11-17 | Pantalla "¿Quién está operando?" sin scroll y por rol | Publicado 2026-11-18 | #60 (`0dd6f193`) | [OP-2026-031_pantalla-quien-opera.md](OP-2026-031_pantalla-quien-opera.md) |
| OP-2026-032 | 2026-11-18 | Comisión fantasma en cliente ajeno COD (DES-04808) | Publicado 2026-11-18 (4 pantallas corregidas) | #58 (`f33a97dc`) | [OP-2026-032_comision-fantasma-cliente-ajeno-cod.md](OP-2026-032_comision-fantasma-cliente-ajeno-cod.md) |
| OP-2026-033 | 2026-11-18 | Revisión de carpetas locales "construacero" en la PC | Revisión terminada (3 copias viejas borradas) | — | [OP-2026-033_carpetas-construacero-en-la-pc.md](OP-2026-033_carpetas-construacero-en-la-pc.md) |
| OP-2026-034 | 2026-11-21 | Sábado 21-nov (Eiker): 7 comisiones recalculadas | Aplicado en producción (sin cambios de código) | — | [OP-2026-034_designado-sabado-tarde-eiker.md](OP-2026-034_designado-sabado-tarde-eiker.md) |
| OP-2026-035 | 2026-11-21 | Buscador con barra `/` y medidas en fracciones | Publicado 2026-11-21 | #62 (`966b26a4`) | [OP-2026-035_buscador-barra-y-fracciones.md](OP-2026-035_buscador-barra-y-fracciones.md) |
| OP-2026-036 | 2026-11-22 | Calendario mensual de sábados designados | Publicado 2026-11-22 | #64 (`c507d849`) | [plan y reporte](../plans/OP-2026-036_calendario-sabados-designado.md) |
| OP-2026-037 | 2026-11-23 | Auditoría reporte carteras, abonos COD y CxC impreso | Diagnóstico (solo lectura; cuadre exacto) | — | [OP-2026-037_auditoria-reporte-carteras-abonos-cod.md](OP-2026-037_auditoria-reporte-carteras-abonos-cod.md) |
| OP-2026-038 | 2026-11-23 | Auditoría de código del flujo completo de CxC | Diagnóstico (atendido en OP-048 a OP-059) | — | [OP-2026-038_auditoria-codigo-cxc.md](OP-2026-038_auditoria-codigo-cxc.md) |
| OP-2026-039 | 2026-11-23 | 4 clientes reportados como pagados sin registro | Diagnóstico (regularizado en OP-060) | — | [OP-2026-039_clientes-reportados-como-pagados.md](OP-2026-039_clientes-reportados-como-pagados.md) |
| OP-2026-040 | 2026-11-23 | Copia de 41 clientes CxC de producción a staging | Hecho en staging | — | [OP-2026-040_copia-clientes-cxc-a-staging.md](OP-2026-040_copia-clientes-cxc-a-staging.md) |
| OP-2026-041 | 2026-11-23 | Estudio caso por caso de clientes CxC en staging | Diagnóstico (cerrado en OP-119) | — | [OP-2026-041_casos-cxc-caso-por-caso.md](OP-2026-041_casos-cxc-caso-por-caso.md) |
| OP-2026-042 | 2026-11-23 | Arreglos CxC en staging (G1, G3, I1 y Cruce) | Publicado vía OP-059 | #66 | [OP-2026-042_arreglos-cxc-staging.md](OP-2026-042_arreglos-cxc-staging.md) |
| OP-2026-043 | 2026-11-23 | Auditoría cliente 219442 (Inversiones Solidere) | Diagnóstico (solo lectura; saldo cuadra) | — | [OP-2026-043_auditoria-cliente-219442-solidere.md](OP-2026-043_auditoria-cliente-219442-solidere.md) |
| OP-2026-044 | 2026-11-23 | Auditoría de 12 clientes con deuda | Diagnóstico (solo lectura; saldos cuadran) | — | [OP-2026-044_auditoria-12-clientes-abonos.md](OP-2026-044_auditoria-12-clientes-abonos.md) |
| OP-2026-045 | 2026-11-23 | TecnoHierro (#937762): búsqueda de abono \$380 | Diagnóstico (regularizado en OP-099) | — | [OP-2026-045_tecnohierro-abono-380.md](OP-2026-045_tecnohierro-abono-380.md) |
| OP-2026-046 | 2026-11-23 | Donaciones, registro de abonos y registro de fallas | Diagnóstico + creado [registro de fallas](REGISTRO-FALLAS-CODIGO.md) | — | [OP-2026-046_donaciones-y-registro-de-abonos.md](OP-2026-046_donaciones-y-registro-de-abonos.md) |
| OP-2026-047 | 2026-11-23 | Abonos no registrados y pruebas completas en staging | Diagnóstico y pruebas en staging | — | [OP-2026-047_abonos-no-registrados-y-pruebas-staging.md](OP-2026-047_abonos-no-registrados-y-pruebas-staging.md) |
| OP-2026-048 | 2026-11-23 | Plan para arreglar 26 fallas de CxC en staging | Plan ejecutado completo (cierre OP-058, prod OP-059) | — | [plan](../plans/OP-2026-048_plan-arreglo-26-fallas-staging.md) |
| OP-2026-049 | 2026-11-23 | Aviso de error y anti doble clic en abonos (staging) | Publicado vía OP-059 | #66 | [OP-2026-049_aviso-error-y-doble-clic-abonos-staging.md](OP-2026-049_aviso-error-y-doble-clic-abonos-staging.md) |
| OP-2026-050 | 2026-11-23 | Abonos atómicos y revisión de auditoría (staging) | Publicado vía OP-059 | #66 | [OP-2026-050_abonos-un-solo-paso-y-auditoria-completa.md](OP-2026-050_abonos-un-solo-paso-y-auditoria-completa.md) |
| OP-2026-051 | 2026-11-23 | Saldo a favor atómico: cargar, devolver, cruzar | Publicado vía OP-059 | #66 | [OP-2026-051_saldo-favor-un-solo-paso-staging.md](OP-2026-051_saldo-favor-un-solo-paso-staging.md) |
| OP-2026-052 | 2026-11-24 | Reabrir y anular despachos sin perder pagos | Publicado vía OP-059 | #66 | [OP-2026-052_reabrir-anular-sin-perder-pagos-staging.md](OP-2026-052_reabrir-anular-sin-perder-pagos-staging.md) |
| OP-2026-053 | 2026-11-24 | Edición profunda sin borrar créditos ni pagos | Publicado vía OP-059 | #66 | [OP-2026-053_edicion-profunda-sin-perder-pagos-staging.md](OP-2026-053_edicion-profunda-sin-perder-pagos-staging.md) |
| OP-2026-054 | 2026-11-24 | Devolver mercancía donada ya no da crédito | Publicado vía OP-059 | #66 | [OP-2026-054_devolucion-donado-sin-credito-staging.md](OP-2026-054_devolucion-donado-sin-credito-staging.md) |
| OP-2026-055 | 2026-11-24 | Archivo de movimientos borrados y Cruce con motivo | Publicado vía OP-059 | #66 | [OP-2026-055_nada-se-borra-sin-rastro-staging.md](OP-2026-055_nada-se-borra-sin-rastro-staging.md) |
| OP-2026-056 | 2026-11-24 | Repaso de OP-042 y simulación corrección N4 | Simulado (aplicado en OP-119) | — | [OP-2026-056_repaso-y-simulacion-n4-staging.md](OP-2026-056_repaso-y-simulacion-n4-staging.md) |
| OP-2026-057 | 2026-11-24 | Acceso, historial completo y consistencia de cartera | Publicado vía OP-059 | #66 | [OP-2026-057_acceso-y-consistencia-staging.md](OP-2026-057_acceso-y-consistencia-staging.md) |
| OP-2026-058 | 2026-11-24 | Prueba final del plan de 30 fallas CxC en staging | Plan terminado 30/30 (publicado en OP-059) | — | [OP-2026-058_prueba-final-y-reporte-clientes.md](OP-2026-058_prueba-final-y-reporte-clientes.md) |
| OP-2026-059 | 2026-11-24 | Paso a producción de arreglos CxC (migraciones 301–309) | Publicado 2026-11-24 (cuadre exacto al centavo) | #66 (`5a323d22`) | [OP-2026-059_paso-a-produccion-cxc.md](OP-2026-059_paso-a-produccion-cxc.md) |
| OP-2026-060 | 2026-11-24 | Registro histórico de 4 pagos ya hechos (Ew, Yahveh, KIA, Ruiz) | Aplicado en producción 2026-11-24 (sin código) | — | [OP-2026-060_pagos-no-registrados-propuesta.md](OP-2026-060_pagos-no-registrados-propuesta.md) |
| OP-2026-061 | 2026-11-24 | Deuda e historial del cliente se actualizan en vivo | Publicado 2026-11-24 (migración 310) | #68 (`42e2cfc5`) | [OP-2026-061_clientes-al-instante.md](OP-2026-061_clientes-al-instante.md) |
| OP-2026-062 | 2026-11-24 | Auditoría y arreglo de Reportes → Crédito (CxC) | Publicado 2026-11-24 (Antigüedad cuadra exacto) | #70 (`8c4ed8ac`) | [OP-2026-062_auditoria-reporte-credito.md](OP-2026-062_auditoria-reporte-credito.md) |
| OP-2026-063 | 2026-11-24 | Construacero Los Guayos en \$0 (Cruce autorizado) | Aplicado en producción 2026-11-24 (sin código) | — | [OP-2026-063_guayos-deuda-en-cero.md](OP-2026-063_guayos-deuda-en-cero.md) |
| OP-2026-064 | 2026-11-24 | Anular despacho "Por aprobar" sin preguntar dinero | Publicado 2026-11-24 (`18488ec6`) | `18488ec6` | [OP-064](OP-2026-064_anular-despacho-por-aprobar-sin-preguntar-dinero.md) |
| OP-2026-065 | 2026-11-24 | Diagnóstico: auditoría que no registraba inicios ni acciones | Diagnóstico (resuelto en Auditoría 2.0, OP-111) | — | [OP-2026-065_auditoria-que-no-registra.md](OP-2026-065_auditoria-que-no-registra.md) |
| OP-2026-066 | 2026-11-24 | Plan "Auditoría 2.0" (cámaras, portero, catálogo, inmutable) | Ejecutado y publicado (ver OP-109 a OP-111) | #99 | [plan](../plans/OP-2026-066_plan-auditoria-2.md) |
| OP-2026-067 | 2026-11-24 | Auditoría de lógica y flujos de inventario (N25–N34) | Diagnóstico (resuelto en OP-097) | — | [OP-2026-067_auditoria-logica-y-flujos-inventario-e2e.md](OP-2026-067_auditoria-logica-y-flujos-inventario-e2e.md) |
| OP-2026-068 | 2026-11-24 | Simulación en staging de las 11 fallas de inventario (N25–N35) | Confirmadas en staging (resuelto en OP-097) | — | [OP-2026-068_simulacion-fallas-inventario-staging.md](OP-2026-068_simulacion-fallas-inventario-staging.md) |
| OP-2026-069 | 2026-11-24 | Cotizaciones que "desaparecen": reenvío, auditoría y limpieza | Publicado 2026-11-24 | #72 (`2f847c2e`) | [OP-2026-069_cotizaciones-que-desaparecen.md](OP-2026-069_cotizaciones-que-desaparecen.md) · [plan](../plans/OP-2026-069_plan-cotizaciones-que-desaparecen.md) |
| OP-2026-070 | 2026-11-24 | Vendedores editan productos en sus despachos por aprobar | Publicado 2026-11-24 (migración 311) | #73 (`b78b6e2f`) | [OP-2026-070_vendedor-edita-despacho.md](OP-2026-070_vendedor-edita-despacho.md) |
| OP-2026-071 | 2026-11-24 | Plan de correcciones de inventario en staging (N25–N35) | Ejecutado en staging (ver OP-075 y OP-097) | — | [plan](../plans/OP-2026-071_plan-correcciones-inventario-staging.md) |
| OP-2026-072 | 2026-11-24 | Tasa en login y sesión PIN persistente de 12 horas | Publicado 2026-11-24 | #75 (`a279b3f2`) | [plan y reporte](../plans/OP-2026-072_tasa-login-y-sesion-12h.md) |
| OP-2026-073 | 2026-11-25 | Revisión de responsividad móvil (`360 px` y `375 px`) | Diagnóstico (resuelto en OP-080) | — | [OP-2026-073_revision-responsividad-movil.md](OP-2026-073_revision-responsividad-movil.md) |
| OP-2026-074 | 2026-11-25 | Plan de arreglo de responsividad móvil | Ejecutado y publicado (ver OP-077 y OP-080) | #77 | [plan](../plans/OP-2026-074_plan-fixeo-responsividad-movil.md) |
| OP-2026-075 | 2026-11-25 | Corrección y re-auditoría de inventario en staging | Auditado en OP-076; consolidado en OP-097 | — | [OP-2026-075_correcciones-y-reauditoria-inventario-staging.md](OP-2026-075_correcciones-y-reauditoria-inventario-staging.md) |
| OP-2026-076 | 2026-11-25 | Auditoría independiente de inventario en staging | Hallazgos cerrados en OP-085, OP-086 y OP-097 | — | [OP-2026-076_auditoria-independiente-inventario-staging.md](OP-2026-076_auditoria-independiente-inventario-staging.md) |
| OP-2026-077 | 2026-11-25 | Arreglo de responsividad móvil (staging → prod) | Publicado 2026-11-25 vía OP-080 | #77 (`fa13d0c2`) | [OP-2026-077_fixeo-responsividad-movil-staging.md](OP-2026-077_fixeo-responsividad-movil-staging.md) |
| OP-2026-078 | 2026-11-25 | Plan para corregir hallazgos de OP-076 (N36–N43) | Ejecutado (ver OP-086 y OP-097) | — | [plan](../plans/OP-2026-078_plan-correccion-hallazgos-auditoria-inventario-staging.md) |
| OP-2026-079 | 2026-11-25 | Solo vista cuadrícula en Clientes, Personal, Cotizaciones y Despachos | Publicado 2026-11-25 vía OP-080 | #77 (`fa13d0c2`) | [OP-2026-079_solo-vista-cuadricula-staging.md](OP-2026-079_solo-vista-cuadricula-staging.md) |
| OP-2026-080 | 2026-11-25 | Paso a producción de OP-077 (móvil) y OP-079 (cuadrícula) | Publicado 2026-11-25 | #77 (`fa13d0c2`) | [plan](../plans/OP-2026-080_plan-llevar-077-079-a-produccion.md) |
| OP-2026-081 | 2026-11-25 | Auditoría del plan OP-080 | Revisión terminada (plan corregido) | — | [OP-2026-081_auditoria-plan-080.md](OP-2026-081_auditoria-plan-080.md) |
| OP-2026-082 | 2026-11-25 | Inventario de carpetas locales fuera de `main` | Revisión terminada | — | [OP-2026-082_inventario-carpetas-locales.md](OP-2026-082_inventario-carpetas-locales.md) |
| OP-2026-083 | 2026-11-25 | Plan de orden de carpeta raíz y carpetas de trabajo | Regla activa en `AGENTS.md` | — | [plan](../plans/OP-2026-083_plan-orden-carpeta-raiz.md) |
| OP-2026-084 | 2026-11-25 | Plan de pruebas completo (~120 pruebas) de inventario | Ejecutado en OP-086 y OP-096 | #83 | [plan](../plans/OP-2026-084_plan-testeo-completo-inventario.md) |
| OP-2026-085 | 2026-11-25 | Cierre urgente de 2 funciones de dinero abiertas (INC-004) | Publicado 2026-11-25 (migración 312) | #83 (`e4500931`) | [INC-004](../incidentes/INC-004-funciones-de-dinero-abiertas-en-produccion.md) |
| OP-2026-086 | 2026-11-25 | Ejecución en staging de correcciones y pruebas de inventario | Consolidado y publicado en OP-097 | #84 | [OP-2026-086_ejecucion-correcciones-y-pruebas-inventario-staging.md](OP-2026-086_ejecucion-correcciones-y-pruebas-inventario-staging.md) |
| OP-2026-087 | 2026-11-25 | Aviso de unidades "por aprobar" visible a vendedores | Publicado vía OP-097 | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-087_aviso-stock-por-aprobar-staging.md) |
| OP-2026-088 | 2026-11-25 | Modal de facturar préstamo y tasa BCV | Pausado/oculto por decisión del dueño | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-088_arreglo-facturar-prestamo-tasa-y-modal.md) |
| OP-2026-089 | 2026-11-25 | Mensaje claro cuando no procede devolución parcial | Publicado vía OP-097 | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-089_mensaje-devolucion-parcial-bloqueada.md) |
| OP-2026-090 | 2026-11-25 | Auditoría DES-04938 (préstamo y reapertura; falla N44-INV) | Auditado (cerrado en OP-091 y OP-097) | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-090_auditoria-despacho-4938-prestamo-y-reabrir.md) |
| OP-2026-091 | 2026-11-25 | Cierre falla N44-INV y lógica de facturar préstamo | N44-INV activo; facturación oculta por defecto | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-091_facturar-prestamo-tasa-pago-y-comision.md) |
| OP-2026-092 | 2026-11-25 | Despacho 100 % préstamo sin exigir método de pago | Publicado vía OP-097 (4 pantallas) | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-092_despacho-solo-prestamo-sin-metodo-de-pago.md) |
| OP-2026-093 | 2026-11-25 | Informe de traspaso de inventario/préstamos en staging | Auditado (OP-094) y cerrado (OP-096) | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-093_informe-traspaso-inventario-prestamos-staging.md) |
| OP-2026-094 | 2026-11-26 | Auditoría independiente del informe de traspaso OP-093 | Hallazgos corregidos en OP-096 | [#86](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/86) | [informe](OP-2026-094_auditoria-informe-traspaso-staging.md) |
| OP-2026-095 | 2026-11-26 | Plan (Fases 0–7) de cierre de hallazgos OP-094 | Fases 0–6 en OP-096; Fase 7 en OP-097 | [#87](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/87) | [plan](../plans/OP-2026-095_plan-correccion-auditoria-traspaso-staging.md) |
| OP-2026-096 | 2026-11-26 | Ejecución en staging de OP-095 (seguridad y préstamos) | Verificado 100 % en staging (publicado en OP-097) | [#84](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/84) | [informe](OP-2026-096_ejecucion-plan-correccion-traspaso-staging.md) |
| OP-2026-097 | 2026-11-26 | Paso a producción: inventario, seguridad y respaldo 26 tablas | Publicado 2026-11-26 (migraciones 313–318) | [#88](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/88) · `9a0859d0` | [plan y constancia](../plans/OP-2026-097_plan-paso-a-produccion-inventario-y-seguridad.md) |
| OP-2026-098 | 2026-11-26 | Auditoría CxC: diferencias visuales Clientes vs. Reportes | Diagnóstico (atendido en OP-101 y OP-114) | — | [informe](OP-2026-098_auditoria-cxc-clientes-vs-reportes.md) |
| OP-2026-099 | 2026-11-26 | TecnoHierro (#937762): abono \$380 USDT con fecha real | Aplicado en producción 2026-11-26 (sin código) | — | [informe](OP-2026-099_tecnohierro-abono-380-usdt.md) |
| OP-2026-100 | 2026-11-26 | Auditoría completa de los 19 PDFs activos | Diagnóstico (resuelto en OP-101 y OP-106) | — | [informe](OP-2026-100_auditoria-todos-los-pdfs.md) |
| OP-2026-101 | 2026-11-26 | Plan integral de arreglo de los 19 PDFs activos | Ejecutado y publicado en OP-106 | — | [plan](../plans/OP-2026-101_plan-fixeo-integral-pdfs-staging.md) |
| OP-2026-102 | 2026-11-27 | PDF Clientes y Personal optimizados para impresión B/N | Publicado 2026-11-27 | [#90](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/90) · `ddb8e2dd` | [OP-2026-102_pdf-clientes-optimizado-impresion.md](OP-2026-102_pdf-clientes-optimizado-impresion.md) |
| OP-2026-103 | 2026-11-27 | Verificador diario automático en staging (12:00 a. m. L–S) | Publicado y activo en GitHub Actions | [#94](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/94) · [#95](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/95) | [OP-2026-103_verificador-diario-automatico-staging.md](OP-2026-103_verificador-diario-automatico-staging.md) |
| OP-2026-104 | 2026-11-27 | Arreglo Kardex y refuerzo del Probador nocturno (1:00 a. m.) | Publicado y verificado en verde | [#92](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/92) · `2ea83fa3` | [OP-2026-104_arreglo-y-mejora-probador-nocturno-staging.md](OP-2026-104_arreglo-y-mejora-probador-nocturno-staging.md) |
| OP-2026-105 | 2026-11-27 | Regla en `AGENTS.md`: avisar impacto en probadores | Publicado en `main` | [#93](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/93) · `13e77f5c` | [OP-2026-105_regla-aviso-cambios-probadores.md](OP-2026-105_regla-aviso-cambios-probadores.md) |
| OP-2026-106 | 2026-11-27 | Paso a producción: 19 PDFs arreglados + Factura en Bs | Publicado 2026-11-27 (1.316 pruebas OK) | [#96](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/96) · `bf13ff02` | [OP-2026-106_publicacion-pdfs-integral-y-factura-bs.md](OP-2026-106_publicacion-pdfs-integral-y-factura-bs.md) |
| OP-2026-107 | 2026-11-27 | Ajuste de ancho y centrado en pantalla Configuración | Publicado 2026-11-27 (solo visual) | `fix/op-107-ancho-configuracion` | [OP-2026-107_ancho-centrado-configuracion.md](OP-2026-107_ancho-centrado-configuracion.md) |
| OP-2026-108 | 2026-11-27 | Auditoría del plan Auditoría 2.0 (`OP-2026-066`) | Diagnóstico (aplicado en OP-109 a OP-111) | — | [OP-2026-108_auditoria-plan-auditoria-2.md](OP-2026-108_auditoria-plan-auditoria-2.md) |
| OP-2026-109 | 2026-11-27 | Auditoría 2.0 Fase 0: `waitUntil`, alarma y anti-borrado | Verificado en staging (publicado en OP-111) | #99 | [OP-2026-109_auditoria-fase-0.md](OP-2026-109_auditoria-fase-0.md) · [plan](../plans/OP-2026-066_plan-auditoria-2.md) |
| OP-2026-110 | 2026-11-27 | Auditoría 2.0 completa (17 cámaras, portero, sellos, CI) | Publicado 2026-11-28 (ver OP-111) | [#99](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/99) · `6a6eb188` | [OP-2026-110_auditoria-2-completa-staging.md](OP-2026-110_auditoria-2-completa-staging.md) · [plan](../plans/OP-2026-066_plan-auditoria-2.md) |
| OP-2026-111 | 2026-11-28 | Paso a producción de Auditoría 2.0 (migraciones 319–322) | Publicado y verificado 2026-11-28 | [#99](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/99) · `6a6eb188` | [OP-2026-111_paso-produccion-auditoria-2.md](OP-2026-111_paso-produccion-auditoria-2.md) |
| OP-2026-112 | 2026-11-28 | Re-auditoría en vivo de hallazgos de OP-023 | Diagnóstico (3 resueltos; VAPID y detalles abiertos) | — | [OP-2026-112_reauditoria-op023-errores.md](OP-2026-112_reauditoria-op023-errores.md) |
| OP-2026-113 | 2026-11-28 | Propiedad del cliente, anti-duplicados y reasignación con comisiones | Publicado 2026-11-29 (323–327); **Etapa A encendida 2026-11-30** | [#111](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/111) · [#112](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/112) · [#117](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/117) | [Plan](../plans/OP-2026-113_plan-propiedad-clientes-staging.md) · [Etapa A](../plans/OP-2026-113_plan-etapa-A-avisar-y-reasignar.md) · [Ejecución](OP-2026-113_propiedad-clientes-ejecucion.md) · [Fase 8](OP-2026-113_fase8-ensayo-general.md) · [Runbook](OP-2026-113_fase9-runbook-produccion.md) |
| OP-2026-114 | 2026-11-28 | Simplificación de Reportes → Por cobrar (Fases 0–3) | Publicado 2026-11-29 (Fase 4 pendiente desde 13-dic) | [#104](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/104) · [#108](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/108) | [OP-2026-114_auditoria-simplificar-reporte-cxc.md](OP-2026-114_auditoria-simplificar-reporte-cxc.md) · [plan](../plans/OP-2026-114_plan-simplificar-reporte-cxc.md) |
| OP-2026-115 | 2026-11-28 | Actualización Masiva: cargar todos los productos sin corte en 150 | Publicado 2026-11-29 | [#103](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/103) · `ff3b9823` | [OP-2026-115_lista-masiva-todos-los-productos.md](OP-2026-115_lista-masiva-todos-los-productos.md) |
| OP-2026-116 | 2026-11-29 | Reparación de git local tras corte durante `git pull` | Resuelto sin pérdidas | — | [OP-2026-116_reparacion-git-carpeta-principal.md](OP-2026-116_reparacion-git-carpeta-principal.md) |
| OP-2026-117 | 2026-11-29 | Revisión de carpetas locales y ramas pendientes | Rescatados OP-098, 099 y 100 | — | [Informe](OP-2026-117_revision-carpetas-y-ramas-pendientes.md) |
| OP-2026-118 | 2026-11-30 | Auditor nocturno ignora 4 comisiones viejas vencidas | Publicado 2026-11-30 (auditor en verde) | [#116](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/116) | [OP-2026-118_auditor-ignora-4-comisiones-vencidas.md](OP-2026-118_auditor-ignora-4-comisiones-vencidas.md) |
| OP-2026-119 | 2026-11-30 | Limpieza de "pagos de más" ocultos + alarma nocturna | Publicado 2026-11-30 (migración 328; 16 → 3 clientes) | [#121](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/121) · `05db1ddb` | [OP-2026-119_auditoria-pagos-de-mas.md](OP-2026-119_auditoria-pagos-de-mas.md) |
| OP-2026-120 | 2026-11-30 | Por cobrar: quitar recuadros "Cuadre contable" y "Pagos de más" | Publicado 2026-11-30 | [#123](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/123) · `e20b7983` | [OP-2026-120_quitar-cuadre-contable-por-cobrar.md](OP-2026-120_quitar-cuadre-contable-por-cobrar.md) |
| OP-2026-121 | 2026-11-30 | Auditoría inventario + Probador nocturno ampliado (133 pasos) | Publicado 2026-11-30 (133/133 en vivo) | #125 (`efccfb0c`) | [OP-2026-121_auditoria-e2e-inventario.md](OP-2026-121_auditoria-e2e-inventario.md) |
| OP-2026-122 | 2026-12-01 | Verificador diario respeta candado de dueño OP-2026-113 | Publicado y verificado en vivo 2026-12-01 | [#129](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/129) · `73da6c65` | [OP-2026-122_verificador-diario-op113.md](OP-2026-122_verificador-diario-op113.md) |
| OP-2026-123 | 2026-11-30 | Sobrante en abonos, pagos combinados, cierre diario y anulación en pareja | Publicado 2026-11-30 (migración 329; sin WhatsApp) | [#127](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/127) | [OP-2026-123_abono-sobrante-cxc-staging.md](OP-2026-123_abono-sobrante-cxc-staging.md) · [plan](../plans/OP-2026-123_plan-abono-sobrante-cxc.md) |
| OP-2026-124 | 2026-12-01 | Corrección N55–N58 y 3 fallas de "Reutilizar despacho" | Publicado 2026-12-01 (migración 330; 1.437 pruebas OK) | [#131](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/131) | [informe](OP-2026-124_correccion-n55-n56-n57-n58-staging.md) · [plan](../plans/OP-2026-124_plan-correccion-n55-n56-n57-n58.md) |
| OP-2026-125 | 2026-12-01 | Sábado 28-nov (Josué Marciales): recálculo de 6 despachos | Aplicado en producción 2026-12-01 (sin código) | [#128](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/128) | [OP-2026-125_designado-sabado-28-josue.md](OP-2026-125_designado-sabado-28-josue.md) |
| OP-2026-126 | 2026-12-01 | Diagrama de flujos actualizado (8 dibujos) y auditoría | Publicado 2026-12-01 | #132 (`a2522616`) | [OP-2026-126_diagrama-flujos-y-auditoria.md](OP-2026-126_diagrama-flujos-y-auditoria.md) · [OP-2026-015](OP-2026-015_mapa-de-negocio.md) |
| OP-2026-127 | 2026-12-01 | Mejora de documentación para vibe coders (5 fases: Registro liviano, archivo oct, Memoria Viva, plantilla y guardián CI) | **Publicado en `main` el 2026-12-01** (solo documentación + 1 prueba CI; sin cambios en producción) | [#134](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/134) | [plan](../plans/OP-2026-127_plan-mejora-documentacion-vibe-coders.md) · [ESTADO-ACTUAL](../ESTADO-ACTUAL.md) |
| OP-2026-128 | 2026-12-01 | Protección contra envíos duplicados (`Idempotency-Key`) en pantallas de inventario, despachos y préstamos (N29/N43) | Publicado 2026-12-01 (solo pantallas; 1.441 pruebas OK) | [#133](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/133) | [OP-2026-128_proteccion-envios-duplicados-pantallas.md](OP-2026-128_proteccion-envios-duplicados-pantallas.md) |
| OP-2026-129 | 2026-12-01 | Herramientas destructivas solo para desarrollador (N41) y cierre verificado de PDF de Crédito (N24) | Publicado 2026-12-01 (servidor + pantalla; 0 cambios en BD) | [#136](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/136) | [OP-2026-129_n41-destructivas-solo-desarrollador-y-n24.md](OP-2026-129_n41-destructivas-solo-desarrollador-y-n24.md) |
| OP-2026-130 | 2026-12-03 | Auditoría y ampliación de colores de trabajadores (12 → 20), liberación de externos/inactivos y contraste en login | En rama `feat/op-130-colores-trabajadores` (sin publicar) | — | [OP-2026-130_auditoria-y-ampliacion-colores-trabajadores.md](OP-2026-130_auditoria-y-ampliacion-colores-trabajadores.md) |

## Carpetas de referencia

- **Memoria Viva (cómo funciona hoy):** `docs/ESTADO-ACTUAL.md`
- **Archivo histórico de octubre 2026:** `docs/operaciones/archivo-2026-10/`
- **Incidentes (fallos graves):** `docs/incidentes/`
- **Decisiones de diseño:** `docs/decisiones/`
- **Planes:** `docs/plans/`
- **Bitácora antigua (hasta 5-sep-2026):** `docs/history/BITACORA.md`

## Cómo agregar un caso

1. Tomar el siguiente número libre (hoy: **OP-2026-131**).
2. Crear el documento siguiendo [`_PLANTILLA-CASO.md`](_PLANTILLA-CASO.md) con `## En resumen` al inicio.
3. Agregar una fila **corta (1–2 líneas)** a la tabla de arriba.
4. Al publicar, anotar la solicitud/commit aquí **y** actualizar la línea de estado arriba del documento del caso.
