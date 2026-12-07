-- ============================================================================
-- 331_op137_cuarentena_duplicados_prefijo.sql
-- OP-2026-137: Cuarentena automática de clientes con mismo número de documento
-- y distinto prefijo (V/J/E/G/P/C), con bandeja de revisión para Administración y Jefe.
--
-- Qué hace:
--   1. Agrega columnas pendiente_revision_duplicado y revision_duplicado_motivo en clientes,
--      con índice parcial para listar la bandeja al instante.
--   2. Crea la función buscar_mismo_numero_distinto_prefijo(...) reutilizando las funciones
--      de OP-2026-113 (op113_doc_letra, op113_doc_numero, clientes_valores_relleno).
--   3. Registra las acciones APROBAR_CLIENTE_CUARENTENA y DESCARTAR_CLIENTE_CUARENTENA
--      en auditoria_catalogo (regla OP-2026-110).
-- Vuelta atrás: 331_op137_cuarentena_duplicados_prefijo_rollback.sql
-- ============================================================================

BEGIN;

-- ── 1. Columnas de cuarentena en clientes ───────────────────────────────────
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS pendiente_revision_duplicado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revision_duplicado_motivo TEXT;

COMMENT ON COLUMN public.clientes.pendiente_revision_duplicado IS
  'OP-2026-137: true cuando el cliente nació desactivado en cuarentena esperando revisión de Administración o Jefe.';
COMMENT ON COLUMN public.clientes.revision_duplicado_motivo IS
  'OP-2026-137: motivo de la cuarentena (ej. mismo_numero_distinto_prefijo).';

CREATE INDEX IF NOT EXISTS idx_clientes_pendiente_revision_dup
  ON public.clientes (cuenta_id, creado_en DESC)
  WHERE pendiente_revision_duplicado = true;

-- ── 2. Búsqueda de mismo número de documento con distinta letra ─────────────
CREATE OR REPLACE FUNCTION public.buscar_mismo_numero_distinto_prefijo(
  p_cuenta_id UUID,
  p_rif TEXT,
  p_excluir UUID DEFAULT NULL,
  p_limite INTEGER DEFAULT 5
)
RETURNS TABLE (
  cliente_id UUID,
  nombre TEXT,
  rif_cedula TEXT,
  telefono TEXT,
  vendedor_nombre TEXT,
  activo BOOLEAN
)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH q AS MATERIALIZED (
    SELECT public.op113_doc_letra(p_rif) AS dl,
           public.op113_doc_numero(p_rif) AS dnum
  ), valido AS MATERIALIZED (
    SELECT q.dl, q.dnum
      FROM q
     WHERE q.dl IS NOT NULL
       AND q.dnum IS NOT NULL
       AND length(q.dnum) >= 6
       AND NOT (q.dnum ~ '^(\d)\1+$')
       AND NOT EXISTS (
         SELECT 1
           FROM public.clientes_valores_relleno r
          WHERE r.tipo = 'documento'
            AND (r.cuenta_id IS NULL OR r.cuenta_id = p_cuenta_id)
            AND (
              r.valor = public.op113_normalizar_rif(p_rif)
              OR public.op113_doc_numero(r.valor) = q.dnum
            )
       )
  )
  SELECT c.id AS cliente_id,
         c.nombre,
         c.rif_cedula,
         c.telefono,
         u.nombre AS vendedor_nombre,
         c.activo
    FROM public.clientes c
    CROSS JOIN valido v
    CROSS JOIN LATERAL (
      SELECT public.op113_doc_letra(c.rif_cedula) AS dl,
             public.op113_doc_numero(c.rif_cedula) AS dnum
      OFFSET 0
    ) k
    LEFT JOIN public.usuarios u ON u.id = c.vendedor_id
   WHERE c.cuenta_id = p_cuenta_id
     AND c.tipo_cliente IS DISTINCT FROM 'personal'
     AND c.pendiente_revision_duplicado = false
     AND (p_excluir IS NULL OR c.id <> p_excluir)
     AND k.dl IS NOT NULL
     AND k.dnum IS NOT NULL
     AND length(k.dnum) >= 6
     AND k.dl <> v.dl
     AND (
       k.dnum = v.dnum
       OR k.dnum = left(v.dnum, length(v.dnum) - 1)
       OR v.dnum = left(k.dnum, length(k.dnum) - 1)
     )
   ORDER BY c.activo DESC, c.creado_en ASC
   LIMIT GREATEST(1, LEAST(COALESCE(p_limite, 5), 20));
$$;

REVOKE ALL ON FUNCTION public.buscar_mismo_numero_distinto_prefijo(UUID, TEXT, UUID, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.buscar_mismo_numero_distinto_prefijo(UUID, TEXT, UUID, INTEGER)
  TO service_role;

-- ── 3. Catálogo de Auditoría 2.0 (regla OP-2026-110) ────────────────────────
INSERT INTO public.auditoria_catalogo (accion, categoria, titulo_es, importancia, oculta_supervisor) VALUES
  ('APROBAR_CLIENTE_CUARENTENA',   'CLIENTE', 'Aprobó cliente en cuarentena (no era duplicado)', 'normal',   false),
  ('DESCARTAR_CLIENTE_CUARENTENA', 'CLIENTE', 'Descartó cliente en cuarentena por duplicado',    'sensible', false)
ON CONFLICT (accion) DO NOTHING;

COMMIT;
