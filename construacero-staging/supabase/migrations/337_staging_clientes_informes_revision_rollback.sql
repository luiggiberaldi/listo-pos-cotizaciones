-- Vuelta atrás de 337_staging_clientes_informes_revision.sql (OP-2026-113 Fase 7).
-- Solo borra las tres vistas de lectura; no toca ningún dato.
BEGIN;
DROP VIEW IF EXISTS public.v_clientes_datos_a_corregir;
DROP VIEW IF EXISTS public.v_clientes_posibles_duplicados;
DROP VIEW IF EXISTS public.v_comisiones_distintas_dueno;
COMMIT;
