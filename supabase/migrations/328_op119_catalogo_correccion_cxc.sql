-- 328_op119_catalogo_correccion_cxc.sql
-- OP-2026-119: limpieza de "pagos de más" (clientes en $0 con pagos que superan sus deudas).
-- Solo agrega al catálogo de auditoría (regla OP-2026-110) la acción usada por la corrección
-- de datos de este caso. No cambia ninguna tabla ni ningún dato del negocio.
-- Reversa: 328_op119_catalogo_correccion_cxc_rollback.sql

INSERT INTO public.auditoria_catalogo (accion, categoria, titulo_es, importancia, oculta_supervisor) VALUES
  ('CORRECCION_DATOS_CXC', 'FINANZAS', 'Corrigió movimientos de cuentas por cobrar (error del sistema)', 'sensible', true)
ON CONFLICT (accion) DO NOTHING;
