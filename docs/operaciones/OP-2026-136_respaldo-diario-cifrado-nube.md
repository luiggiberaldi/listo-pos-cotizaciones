# OP-2026-136 — Respaldo diario automático y cifrado en la nube (plan gratis de Supabase)

**Fecha:** 2026-12-06 · **Estado:** Publicado y activo en GitHub Actions (2026-12-06) · **Solicitud / commit:** [#141](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/141) · `3f8b0b59`

## En resumen

- **Qué se hizo:** tras bajar Supabase al plan gratis (que ya no incluye respaldos diarios automáticos de Supabase), se creó un **respaldo diario automático en la nube** que corre todos los días a las **3:00 a. m. (hora VE)** en GitHub Actions, incluso con la computadora del negocio apagada.
- **Qué significa para el negocio:** cada madrugada se guarda una copia completa de la base de datos (esquemas `public`, `auth` y `storage`), **cifrada con contraseña AES-256**, verificada automáticamente y conservada durante **14 días** (con borrado automático de copias viejas). Si algún día falla, GitHub avisa por correo. Esto complementa el respaldo semanal completo en Google Drive (`OP-2026-028`, que incluye también las fotos y el código).
- **Estado y siguiente paso:** **publicado y activo el 2026-12-06** vía solicitud [#141](https://github.com/luiggiberaldi/listo-pos-cotizaciones/pull/141), con secretos configurados y verificado en vivo en GitHub Actions.

---

## 1. Qué cambió para el negocio

- **Horario:** todos los días a las **3:00 a. m. Venezuela** (`0 7 * * *` UTC), una hora después del Auditor nocturno y sin usuarios operando. También se puede disparar manualmente desde GitHub Actions en cualquier momento.
- **Seguridad y privacidad:**
  - Lee la base de datos en modo **solo lectura** (sin bloqueos ni modificaciones) por el Session Pooler IPv4 de Supabase (`aws-1-us-west-2.pooler.supabase.com:5432`).
  - Antes de subir nada, **verifica** tamaño mínimo (> 500 KB), integridad (`pg_restore --list`) y presencia de las 9 tablas críticas (`clientes`, `notas_despacho`, `cuentas_por_cobrar`, `productos`, `comisiones`, `usuarios`, `cotizaciones`, `configuracion_negocio`, `auditoria_cambios`).
  - **Cifra** el respaldo con `AES-256-CBC` + `PBKDF2` (600.000 iteraciones) usando la clave secreta `BACKUP_ENCRYPTION_KEY`.
  - **Auto-prueba el descifrado** en la misma ejecución para garantizar que el archivo cifrado abre limpio, y **borra** las copias sin cifrar antes de subir el artefacto privado.
  - Retención automática de **14 días** (~180 MB en total, holgado dentro del límite gratis de 500 MB de GitHub Actions).
- **Cómo descifrar en caso de emergencia:**
  1. Descargar el artefacto `respaldo-main-AAAA-MM-DD` desde GitHub Actions.
  2. Ejecutar en terminal:
     `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in respaldo-main-AAAA-MM-DD.dump.enc -out respaldo.dump`
  3. Introducir la clave `BACKUP_ENCRYPTION_KEY` guardada por el dueño.

---

## 2. Verificación, respaldo e impacto en probadores (OP-2026-105)

- **Pruebas:**
  - `src/utils/__tests__/respaldoDiarioOp136.test.js`: verifica horario, permisos mínimos, cifrado AES-256, prueba de descifrado, borrado previo de copias sin cifrar, validación de tablas críticas, retención de 14 días y conexión IPv4.
  - `documentacionOp127.test.js`: valida registro y enlaces.
  - Prueba en vivo en GitHub Actions (`workflow_dispatch`): se ejecuta al publicar para confirmar tamaño real, conteo de tablas, cifrado y subida del artefacto.
- **Respaldo previo:** No aplica (0 cambios en base de datos, 0 cambios en código de la app).
- **Probadores automáticos (`OP-2026-105`):**
  - **Verificador diario (12:00 a. m.), Probador nocturno (1:00 a. m.) y Auditor nocturno (2:00 a. m.):** sin impacto (el respaldo corre a las 3:00 a. m. en un flujo independiente).
  - **Pruebas locales (`vitest`):** se agrega `src/utils/__tests__/respaldoDiarioOp136.test.js`.

---

## 3. Detalle técnico (referencia para la IA)

- **Archivos nuevos/modificados:**
  - `.github/workflows/respaldo-diario-main.yml`: flujo diario con `postgresql-client-17`, `pg_dump --format=custom --compress=9`, `pg_restore --list`, cifrado OpenSSL `aes-256-cbc -pbkdf2 -iter 600000`, `actions/upload-artifact@v4` (14 días) y alerta opcional `MAIN_ALERT_WEBHOOK`.
  - `src/utils/__tests__/respaldoDiarioOp136.test.js`: pruebas de contrato del flujo.
  - `docs/operaciones/OP-2026-136_respaldo-diario-cifrado-nube.md`, `docs/operaciones/REGISTRO.md`, `docs/ESTADO-ACTUAL.md`.
- **Secretos de GitHub requeridos:** `MAIN_DB_PASSWORD`, `BACKUP_ENCRYPTION_KEY` (mínimo 16 caracteres) y opcional `MAIN_ALERT_WEBHOOK`.
