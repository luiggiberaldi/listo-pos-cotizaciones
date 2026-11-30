-- Reversa de 328_op119_catalogo_correccion_cxc.sql (solo si no hay filas de auditoría que la usen).
DELETE FROM public.auditoria_catalogo c
 WHERE c.accion = 'CORRECCION_DATOS_CXC'
   AND NOT EXISTS (SELECT 1 FROM public.auditoria a WHERE a.accion = 'CORRECCION_DATOS_CXC');
