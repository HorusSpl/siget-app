# SIGET — Sistema de Gestión de Escalado y Trazo

Proyecto inicial funcional para desarrollar y desplegar en Netlify con Supabase.

## Incluye
- Interfaz React adaptable a escritorio y móvil.
- Inicio de sesión con Supabase Auth (cuando se configuren las variables).
- Modo demostración para revisar la interfaz sin credenciales.
- Formulario para Copias, Modificación y Cambios.
- Bandejas de solicitudes, aprobaciones y atención.
- Esquema SQL inicial para perfiles, roles, solicitudes, aprobadores e historial.
- Funciones SQL transaccionales para la primera decisión de aprobación y cierre de atención.
- Configuración básica de Netlify.

## Requisitos
- Node.js 20 o superior
- Proyecto Supabase
- Cuenta Netlify

## Ejecutar localmente
1. Descomprime el proyecto.
2. Ejecuta `npm install`.
3. Copia `.env.example` a `.env` y completa `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
4. En Supabase, ejecuta `supabase/schema.sql` desde SQL Editor.
5. Ejecuta `npm run dev`.

Sin variables de Supabase puedes entrar en modo demostración para recorrer la interfaz. El guardado real requiere Supabase.

## Despliegue en Netlify
1. Sube el proyecto a un repositorio Git.
2. Importa el repositorio desde Netlify.
3. Build command: `npm run build`.
4. Publish directory: `dist`.
5. Configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en las variables de entorno de Netlify.
6. No publiques nunca `SUPABASE_SERVICE_ROLE_KEY` en variables `VITE_*` ni en código del navegador.

## Pendientes antes de producción
Este paquete es la base de desarrollo, no debe usarse aún para procesos reales. Hay que completar y probar:
- Asignación administrativa de usuarios, roles y aprobadores por proceso.
- Pantallas de detalle y acciones de aprobar/rechazar con comentarios.
- Asignación/gestión de trazador y estado En proceso.
- Notificaciones por correo y registro de entrega.
- Validación y consulta de OP/referencia con el Excel maestro.
- Sincronización programada de la carpeta de red.
- Auditoría, pruebas de seguridad y políticas RLS revisadas con los perfiles reales.

Los aprobadores de cada proceso deben cargarse en `request_approvers` al crear una solicitud. La función SQL impide que un segundo aprobador decida después de que el estado haya cambiado.
