# SIGET – gestión de solicitudes y administración de usuarios

## Conexión con Supabase

1. Copia `.env.example` como `.env`.
2. Configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con los datos públicos de tu proyecto Supabase.
3. Instala dependencias con `npm install`.
4. Genera la aplicación con `npm run build`.
5. Publica el contenido de `dist/` en Netlify mediante despliegue manual.

No incluyas claves `secret`, `service_role` ni contraseñas en `.env` ni en el ZIP del navegador.

## Administración de usuarios

El módulo Usuarios utiliza la Edge Function `admin-users` de Supabase para listar, crear, activar/desactivar y restablecer contraseñas. La función debe estar desplegada en el mismo proyecto y sus secretos administrativos deben permanecer en Supabase.

La función verifica la sesión y el rol Administrador. El registro público no forma parte del flujo: las cuentas se crean desde el módulo Usuarios.

## Catálogo de OP

El catálogo `src/data/productionOrders.json` acompaña esta versión como catálogo inicial. La sincronización compartida del catálogo con Supabase requiere completar la integración del módulo Datos.

## Alcance de esta versión

Esta actualización conecta autenticación y administración de usuarios con Supabase. Los módulos de solicitudes, aprobaciones, atención, indicadores y catálogos todavía conservan partes del flujo local de la versión anterior y deben migrarse por etapas antes de considerar SIGET completamente centralizado.
