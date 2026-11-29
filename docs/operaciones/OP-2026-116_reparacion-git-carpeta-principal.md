# OP-2026-116 — Reparación de la carpeta principal tras un corte de sesión

**Fecha:** 2026-11-29 · **Tipo:** incidente local (no afectó producción ni GitHub) · **Estado:** resuelto y verificado

## En resumen

- La sesión de trabajo se cortó justo mientras la carpeta principal (`construacero`) se ponía al día con GitHub después de publicar #105.
- El corte dejó **llenos de ceros** varios archivos internos de git (el sistema que guarda el historial de versiones) y dos documentos. Es como si se hubiera ido la luz mientras se escribía una hoja: la hoja quedó en blanco.
- **No se perdió nada**: todas las versiones guardadas estaban sanas y GitHub no se tocó. Se reparó sin tocar ningún trabajo, y la carpeta quedó igual a GitHub y limpia.

## Qué pasó

1. 2026-11-29 ~09:13: se unió la solicitud de cambio #105 (documentación de OP-2026-114) y se pidió poner al día la carpeta principal (`git pull`).
2. La sesión terminó a mitad de ese paso.
3. Al volver, git respondía `index file corrupt` y `your current branch appears to be broken`.

## Qué estaba dañado

| Archivo | Para qué sirve | Estado |
|---|---|---|
| `.git/refs/heads/main` | Dice en qué versión está la carpeta | 41 bytes en cero |
| `.git/refs/remotes/origin/main` | Recuerda en qué versión está GitHub | En cero |
| `.git/ORIG_HEAD` | Versión anterior (para deshacer) | En cero |
| `.git/index` | Registro interno de los archivos de la carpeta | En cero (270 KB) |
| `README.md` y `docs/plans/OP-2026-114_plan-simplificar-reporte-cxc.md` | Los dos documentos que traía #105 | Llenos de ceros (mismo tamaño, sin contenido) |

**Sano:** los 28 objetos de git escritos ese día (ninguno vacío), las versiones `1200196f` (#104) y `f9120b11` (#105), y el resto de archivos de la carpeta.

## Cómo se reparó

1. **Respaldo** de los archivos dañados en `construacero-backups/git-reparacion-20261129/` (no se sube a GitHub).
2. `main` y `origin/main` apuntados a `f9120b11` (la versión de GitHub, que ya incluye #105).
3. Índice dañado apartado y **reconstruido** desde esa versión (`git reset`, que no toca los archivos de trabajo).
4. `git status` mostró solo los dos documentos dañados; se comprobó que estaban llenos de ceros (0 caracteres con contenido) y se **restauraron** desde la versión guardada.
5. `ORIG_HEAD` dañado se borró (git lo vuelve a crear solo).

## Verificación

- `git status`: `main...origin/main`, sin cambios pendientes.
- `git fsck --connectivity-only`: sin errores.
- El README volvió a tener su texto ("publicadas en producción el 2026-11-29").
- La carpeta `node_modules` (herramientas del programa) quedó intacta: 473 elementos.

## Qué aprender

- Si una sesión se corta durante una actualización de git, **revisar `git status` antes de seguir**. Si aparece "index file corrupt", no borrar nada: respaldar, reparar referencias y reconstruir el índice como arriba.
- Relacionado: al borrar carpetas de trabajo que tengan un **atajo** a `node_modules`, quitar primero el atajo (`rmdir`), para no borrar la carpeta compartida.

## Otro hallazgo del mismo día

Dos casos distintos usaban el número **OP-2026-113**: la solicitud #103 (Actualización Masiva) y el trabajo en curso "Propiedad del cliente" (carpeta `construacero-op113`). Como #103 no estaba publicada, se renumeró a **OP-2026-115**.
