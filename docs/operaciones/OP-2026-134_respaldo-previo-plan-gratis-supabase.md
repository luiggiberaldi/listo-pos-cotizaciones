# OP-2026-134 — Respaldo completo de producción previo al paso a plan gratuito de Supabase

**Fecha:** 2026-12-06 · **Estado:** Publicado en `main` el 2026-12-23 (respaldo verificado en PC y Google Drive; solo lectura en producción) · **Solicitud / commit:** #159

## En resumen

- **Qué se hizo:** se guardó una copia de seguridad completa de la base de datos de producción (`listopos cotización`) y de sus 1.263 archivos adjuntos en una carpeta fija (que no se borra con la rotación semanal), se comprobó con una prueba de restauración real y se subió también a Google Drive. Además, se verificó que el consumo actual cumple los requisitos para bajar temporalmente al plan gratuito de Supabase.
- **Qué significa para el negocio:** si durante el mes en el plan gratuito ocurre cualquier problema (ya que el plan gratis no hace copias diarias automáticas en Supabase), existe una copia íntegra y probada de todo el sistema lista para restaurar, tanto en la PC como en la nube.
- **Estado y siguiente paso:** respaldo terminado y comprobado. El dueño solo debe confirmar en Supabase (**Organization → Usage → Egress**) que el tráfico mensual esté por debajo de 5 GB antes de hacer clic en cambiar de plan.

---

## 1. Qué se guardó y dónde vive

| Elemento | Cantidad / Tamaño | Ubicación |
|---|---|---|
| Base de datos completa (`esquema.sql` + `datos.sql`) | 96 tablas · 85.935 filas | `C:\Users\luigg\Desktop\construacero-backups\pre-plan-gratis-2026-12-06\base-de-datos\` |
| Archivos adjuntos permanentes (sin `pdf-temp`) | 1.263 / 1.263 archivos (~72,8 MB) | `C:\Users\luigg\Desktop\construacero-backups\pre-plan-gratis-2026-12-06\archivos\` |
| Copia en la nube (Google Drive, carpeta privada) | `datos.zip` (78,22 MB) + `resumen.json` | `G:\Mi unidad\construacero-respaldos\pre-plan-gratis-2026-12-06\` |

Al llamarse `pre-plan-gratis-2026-12-06` (y no `semanal-*`), **ninguna rotación automática semanal la va a borrar**, ni en la PC ni en Google Drive.

### Verificación para pasar al plan gratuito de Supabase

- **Complementos de pago activos:** ninguno extra (solo el servidor base `Micro`, que pasa automáticamente a `Nano` al cambiar al plan gratis).
- **Base de datos:** 71 MB usados de 500 MB permitidos (~14 %).
- **Almacenamiento (Storage):** 124 MB en total (incluyendo `pdf-temp`) de 1 GB permitido (~12 %).
- **Proyectos activos en la organización:** 1 de 2 permitidos.
- **Usuarios de acceso (`auth.users`):** 3 de 50.000 permitidos.
- **Pendiente de revisar en pantalla:** tráfico mensual (*Egress*, límite 5 GB/mes) en **Organization → Usage**.
- **Avisos del mes en plan gratis:** sin copias diarias de Supabase (cubierto con esta copia y el respaldo semanal de los sábados); pausa tras 7 días sin actividad (mitigada por el uso diario y el Auditor nocturno de las 2:00 a. m.); servidor pasa de 1 GB a 500 MB de RAM (`Nano`).

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:** prueba real de restauración en PostgreSQL 17 local con `scripts/verify-logical-backup.mjs`: **PASS** — **48/48 tablas de negocio (`public.*`) con conteo exacto al 100 %**, 94/96 tablas totales (las 2 omitidas son tablas internas vacías de Supabase `realtime.subscription` y `vault.secrets` con 0 filas). Integridad de copia en Google Drive verificada al byte (`datos.zip` = 78,22 MB).
- **Respaldo previo:** esta misma operación es el respaldo (`C:\Users\luigg\Desktop\construacero-backups\pre-plan-gratis-2026-12-06`). No se modificó ningún dato en producción.
- **Probadores automáticos:** **No afecta** al Verificador diario en staging, ni al Probador nocturno, ni al Auditor de saldos en producción, ni a `vitest` (solo se leyó producción y se agregó documentación).

---

## 3. Detalle técnico (referencia para la IA)

- **Proyecto Supabase:** `oyfyuszgjwcepjpngclv` (`listopos cotización`, `us-west-2`, org `tkeuvfhheuxdzlyukomj`).
- **Scripts usados:** `scripts/backup-supabase-logical.mjs` + descarga de `storage.objects` (excluyendo `pdf-temp`) + `scripts/verify-logical-backup.mjs`.
- **Huellas SHA-256:**
  - `esquema.sql`: `d0b436dfe650f26e36e6ad7413cc92d7165c6be63c95d2ad89d55746600ab9a3`
  - `datos.sql`: `a7b340181f5ad83d5ddd253b49faee3b300b74f1960a06c766caefe6a099112f`
- **Número asignado:** `OP-2026-134` (se dejó libre `OP-2026-133`, ya usado en el worktree `construacero-op133` para la auditoría Pro vs. Gratis).
