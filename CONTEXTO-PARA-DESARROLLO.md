# Plataforma Frutal Yogurt — guía para quien desarrolle (y para su Claude)

Dueño: Ricardo (`administrador_ricardo`). Responder en español, breve y directo.

## Cómo correrla en tu computadora
1. `cd app && npm install` (instala backend y frontend; revisa `package.json`).
2. Crea `backend/.env` copiando `backend/.env.example`. **Usa una base de datos de PRUEBA propia** (un proyecto/branch gratis de Neon), nunca la de producción. Pide a Ricardo solo lo que necesites, nunca claves de producción.
3. `npm run dev` (backend en :4000 + frontend en http://localhost:5173). Si cambias el backend, reinícialo.
4. Crear usuarios de prueba: `cd backend && npm run create-user -- usuario 'contraseña'` (comillas simples). Otros: `list-users`, `reset-password`, `delete-user`. **Estos scripts afectan la base del `.env`**: con tu `.env` de prueba solo tocan tu base.

## Reglas de trabajo
- Nada se publica sin que Ricardo lo decida. Render despliega solo desde la rama `main` de GitHub.
- Trabaja en una **rama** propia (`git checkout -b modulo-xyz`) y entrega tu módulo como Pull Request (o como archivos/diff si no usas GitHub) para que Ricardo lo pruebe en localhost antes de unirlo.
- `frontend/src/App.jsx` es enorme (~16 mil líneas) y es donde más chocan los cambios. **Cada módulo nuevo va en su propio archivo** (ejemplo: `frontend/src/DesarrolloProveedores.jsx`) y en `App.jsx` solo se agrega: el `import`, una entrada en `DEPTOS` y la línea que lo renderiza (`dp === "clave" && <Modulo … />`). Así se evitan conflictos al unir.
- Backend: colecciones nuevas se agregan al set `COLLECTIONS` de `backend/server.js` (y `ETIQUETA_COLECCION`); listas simples a `LISTS`. Permisos especiales en `checkCollectionRole`.
- Nunca subir: `backend/.env`, `backend/seed/` (sueldos de empleados), bases `.sqlite`, claves. Ya están ignorados; no los fuerces.
- Antes de entregar: `node --check backend/server.js` y que el frontend compile (`npm run build` en frontend o `esbuild`).

## Arquitectura
- Backend Express + Postgres (Neon) con colecciones JSONB (`collection_items`) y listas (`config_lists`); sesiones propias. Frontend React 18 + Vite. Hosting en Render.
- Hooks de datos: `usePersistedCollection(nombre)` (arreglo de objetos con `id`; sincroniza solo los cambios) y `usePersistedList(nombre, fallback)` (listas simples) en `frontend/src/hooks/persistence.js`.
- Estilos compartidos: objetos `T` (colores) y `sx` (estilos) en `App.jsx`; los módulos externos los reciben por props (ver cómo se pasan en `DesarrolloProveedores` y `VentasAlmacen`).
- Roles: admin, sucursal, inventarios, auditor, rrhh. Dueños (`DUENOS`): administrador_ricardo/ramiro/carlos/mateo (en `server.js`, `App.jsx` y varios `.jsx`; si se agrega un dueño hay que actualizar todas las listas — buscar `administrador_carlos`). `CONC_USUARIOS` = dueños + quienes vean Control financiero.
- Menú: array `DEPTOS` en `App.jsx` (`grupo: "control"` lo pone en Control financiero) y `CONTROL_KEYS`.

## Módulos existentes (resumen)
Cortes (recepción, conteo, auditoría, historial), Control interno › Control cortes, Inventarios, Registro de asistencia y Nómina de sucursales, Tesorería, Bancos, Ventas de almacén, Cuentas por cobrar, Nóminas, Cotizaciones (con autorización de dueños), Capital Humano › Empleados 2026 y Aguinaldo (solo dueños), Pendientes (hilos, respuestas, "Mi día"), Procesos, Checador con huella/rostro, Desarrollo de proveedores (Compras).

## Convenciones
- Español en toda la interfaz. Sin librerías nuevas sin consultarlo.
- Datos sensibles (sueldos, RR. HH.) solo para dueños, también en el servidor.
- Los cambios de backend requieren reiniciar; recomendar Cmd+Shift+R en el navegador.
