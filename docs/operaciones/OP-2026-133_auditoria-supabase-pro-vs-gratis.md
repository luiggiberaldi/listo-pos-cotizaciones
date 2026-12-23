# OP-2026-133 — Auditoría de costos: Supabase Pro vs. plan Gratis

**Fecha:** 2026-12-04 · **Estado:** Publicado en `main` el 2026-12-23 (diagnóstico de solo lectura; sin cambios en producción) · **Solicitud / commit:** #159

## En resumen

- **Veredicto:** hoy **conviene seguir pagando el plan Pro (\$25/mes)** y no bajar todavía al plan Gratis. Además, comprobamos que **no estás pagando extras ocultos**: solo pagas el mínimo del plan Pro.
- **Por qué no conviene bajar hoy:** aunque el espacio de datos (70 MB de 500 MB) y las fotos (124 MB de 1 GB) caben de sobra en el plan Gratis, hay **3 riesgos reales**:
  1. **Respaldos diarios:** el plan Gratis **no hace copias de seguridad automáticas**. Hoy los respaldos diarios de Supabase Pro son tu **única red de seguridad reciente**, porque el respaldo semanal a Google Drive (`OP-2026-028`) **lleva 19 días sin correr** (última copia: 15 de noviembre de 2026).
  2. **Tráfico mensual de salida (Egress):** el plan Gratis corta en **5 GB al mes** y si te pasas restringe el sistema. Construacero hace unas **320.000 consultas al mes** (listas completas de clientes y productos, más vigilantes nocturnos), lo que nos pone cerca de ese límite. Falta confirmar la barra exacta en tu panel de Supabase (toma 10 segundos).
  3. **Velocidad en horas pico:** el plan Gratis te baja a la **mitad de memoria** (de 1 GB a 0,5 GB compartida), lo que puede volver más lentas las mañanas de ventas (9 a 11 a. m.).
- **Estado y siguiente paso:** solo lectura, nada se tocó en producción. Siguiente paso sugerido: revisar en 10 segundos tu barra de **Egress** en el panel de Supabase y reactivar/automatizar el respaldo diario en la nube.

---

## 1. Comparación real: tu uso hoy vs. plan Gratis y plan Pro

Medición hecha en vivo sobre producción el **2026-12-04**:

| Qué se midió | Plan Gratis (\$0/mes) | Plan Pro (\$25/mes) | Uso real de Construacero hoy | ¿Alcanza con Gratis? |
|---|---|---|---|---|
| **Tamaño de la base de datos** | 500 MB (límite duro) | 8 GB incluidos | **70 MB** (14 % del límite gratis). Crece ~15–20 MB/mes (~1,5 a 2 años antes de llegar a 500 MB). | 🟢 Sí, sobra |
| **Fotos y archivos (Storage)** | 1 GB total (máx. 50 MB/archivo) | 100 GB | **124 MB** (1.322 archivos; el más grande pesa 0,97 MB). | 🟢 Sí, sobra |
| **Cuentas de acceso (Auth)** | 50.000 activas/mes | 100.000/mes | **1 cuenta activa** (el equipo de ~9 personas entra con PIN sobre 1 cuenta). | 🟢 Sí, sobra |
| **Funciones en la nube (Edge)** | 500.000/mes | 2.000.000/mes | **0** (la lógica corre en Cloudflare, no en Supabase). | 🟢 No se usa |
| **Actualización en vivo (Realtime)** | 200 conexiones · 2M mensajes/mes | 500 conexiones · 5M/mes | ~9 operadores (~200–350 conexiones/día). | 🟢 Sí, sobra |
| **Pausa por inactividad** | Se apaga tras 7 días sin uso | Nunca se apaga | Se usa lunes a sábado + tareas automáticas diarias. | 🟢 No se pausaría |
| **Respaldos automáticos diarios** | **Ninguno (0)** | **Diarios (7 días de historial)** | **Activos del 27/11 al 04/12.** Son hoy tu única copia reciente (Drive detenido desde 15/11). | 🔴 **Crítico** |
| **Tráfico de salida (Egress)** | **5 GB/mes** sin caché (+ 5 GB caché) | **250 GB/mes** | **~79.000 peticiones/semana (~320.000/mes).** Estimado en zona amarilla/roja (~2 a 5+ GB/mes). | 🟡/🔴 **Verificar en panel** |
| **Memoria y potencia** | **Nano** (~0,5 GB RAM compartida) | **Micro** (1 GB RAM, incluida) | Hoy en Micro: **100 % en memoria caché**, 12 de 60 conexiones. Bajar a Nano reduce la memoria a la mitad. | 🟡 Riesgo de lentitud |
| **Historial de registros (Logs)** | Solo **1 día** | **7 días** | Útil para investigar fallos o informes semanales de velocidad. | 🟡 Menor visibilidad |
| **Extras pagados (Add-ons)** | — | Solo Micro (cubierta por crédito del Pro) | **0 extras innecesarios** (sin PITR, sin ramas, sin IPv4 extra). | 🟢 Sin cobros ocultos |

---

## 2. Los 3 motivos para seguir en Pro hoy (y qué haría falta para bajar)

### Motivo 1: Respaldos diarios (el más urgente)
- El plan Pro guarda una copia completa automática todos los días (verificamos las 8 copias consecutivas del 27/11 al 04/12).
- El plan Gratis **no incluye copias de seguridad**.
- Al revisar tu carpeta de Google Drive (`G:\Mi unidad\construacero-respaldos`), la última copia semanal es del **15 de noviembre de 2026** (hace 19 días), probablemente porque la PC estuvo apagada los sábados a las 7 p. m.
- **Conclusión:** si apagas Pro hoy sin arreglar antes un respaldo diario automático en la nube, quedas expuesto a perder semanas de ventas ante un accidente.

### Motivo 2: Tráfico de salida mensual (Egress)
- El plan Gratis tiene un tope de **5 GB al mes** de tráfico sin caché; si te pasas, Supabase puede restringir el acceso al sistema en pleno horario laboral.
- Producción recibe entre **10.000 y 14.700 consultas de datos por día hábil**, incluyendo listas completas de 1.358 clientes y 500 productos, más las lecturas nocturnas de los vigilantes automáticos.
- Como la llave técnica local no tiene permiso para leer la factura de la organización, **puedes confirmar el número exacto en 10 segundos**:
  1. Entra a `supabase.com/dashboard`.
  2. Arriba a la izquierda entra a tu organización → **Usage** (Uso).
  3. Mira la barra de **Egress**: si está por debajo de **2,5 GB/mes** vas cómodo; si pasa de **4 GB/mes**, el plan Gratis se te trancaría.

### Motivo 3: Estabilidad y velocidad en horario de ventas
- Hoy el sistema trabaja en un motor **Micro (1 GB de memoria)** donde el 100 % de las consultas se responden desde memoria rápida.
- El plan Gratis baja a **Nano (0,5 GB compartida)**, sin soporte técnico si algo pasa un lunes a las 10 a. m. Por \$25/mes (~0,83 USD al día), es un seguro muy económico para un sistema donde facturan y despachan ~9 personas.

### ¿Cuándo SÍ podrías bajar a Gratis sin arriesgar el negocio?
Solo si antes se cumplen estas 3 condiciones:
1. Confirmar en el panel de Supabase que el **Egress mensual** está cómodamente por debajo de **2,5–3 GB/mes** (o reducir primero las consultas repetidas de clientes/usuarios).
2. Dejar funcionando un **respaldo automático diario en la nube** que no dependa de que tu PC esté encendida (por ejemplo, desde GitHub Actions).
3. Aceptar el riesgo de menor memoria en horas pico y ausencia de soporte de Supabase.

---

## 3. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** auditoría 100 % de solo lectura sobre producción (`oyfyuszgjwcepjpngclv`) + prueba automática de documentación `documentacionOp127.test.js` (`5/5` en verde).
- **Respaldo previo:** no aplica (no se modificó base de datos ni código de producción).
- **Probadores automáticos:** **ningún impacto** en el Verificador diario de staging, el Probador nocturno completo, el Auditor de saldos y comisiones ni las pruebas de código/PDFs.

---

## 4. Detalle técnico (referencia para la IA)

- **Proyecto auditado:** `oyfyuszgjwcepjpngclv` ("listopos cotización", organización `tkeuvfhheuxdzlyukomj`, región `us-west-2`, creado `2026-04-05`). Proyecto de staging separado: `spupqgkdsgohxxfoxydl`.
- **Cómputo y extras:** `ci_micro` (1 GB RAM, 2 vCPU compartidas, \$0,01344/h ~\$10/mes cubiertos por el crédito del plan Pro). `functions: 0`, `branches: 0`, `pitr_enabled: false`, `walg_enabled: true`.
- **Base de datos (2026-12-04):** `69,87 MB` total (vs. `58 MB` el 2026-11-16 → +12 MB en 18 días). Tablas principales: `auditoria` (`11,83 MB`, 27.582 filas), `system_logs` (`8,06 MB`, 9.036 filas desde 2026-06-16), `inventario_movimientos` (`4,20 MB`, 8.451 filas), `inventario_operaciones` (`3,09 MB`, 2.580 filas), `auditoria_cambios` (`2,91 MB`, 1.878 filas en 6 días, ~250–430 filas/día hábil), `notas_despacho` (`2,90 MB`, 3.034 filas), `auditoria_peticiones` (`0,60 MB`, 1.294 filas en 6 días).
- **Storage:** `123,98 MB` totales (`productos`: 72,32 MB / 1.254 archivos; `pdf-temp`: 51,21 MB / 59 archivos; `branding`: 0,39 MB / 1; `seguimiento_evidencias`: 0,06 MB / 8).
- **Auth:** 3 usuarios totales en `auth.users`, 1 activo en los últimos 30 días.
- **Tráfico (7 días, 28/11–04/12):** `78.901` peticiones totales (`usage.api-counts`: días hábiles entre 9.538 y 14.707 peticiones REST/día, 1.009–1.581 auth/día, 192–346 realtime/día, 63–474 storage/día). `edge_logs` solo incluye `response.headers.content_length` en ~14 % de las respuestas porque PostgREST responde en streaming comprimido; tamaños JSON sin comprimir de referencia: `clientes` (1.358 filas) = `1.187 KB`, `cuentas_por_cobrar` (1.090 filas) = `595 KB`, `transportistas` (553 filas) = `398 KB`, `productos` (500 filas) = `361 KB`.
- **Limitación de lectura:** `GET /v1/organizations/tkeuvfhheuxdzlyukomj` devolvió `403 Forbidden` con el token local; el medidor oficial de facturación de Egress solo es visible desde el panel web del dueño.
