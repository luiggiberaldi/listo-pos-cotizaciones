-- PRODUCCIÓN — copia de 337_staging_clientes_informes_revision_rollback.sql (ensayada en staging, Fase 8). Antes: apagar interruptores y volver a
-- publicar el servidor anterior; guardar los datos que esta vuelta atrás borra (ver guion de la Fase 9).
-- Vuelta atrás de 327_clientes_informes_revision.sql (OP-2026-113 Fase 7).
-- Solo borra las tres vistas de lectura; no toca ningún dato.
BEGIN;
DROP VIEW IF EXISTS public.v_clientes_datos_a_corregir;
DROP VIEW IF EXISTS public.v_clientes_posibles_duplicados;
DROP VIEW IF EXISTS public.v_comisiones_distintas_dueno;
COMMIT;
