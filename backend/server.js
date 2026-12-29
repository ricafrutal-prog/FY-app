import express from "express";
import cors from "cors";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";
import { initDb, listCollection, upsertItem, deleteItem, getItem, getList, setList, getUserByUsername, updatePreferencias, abrirSesion, cerrarSesion, listarSesiones, listUsers, registrarBitacora, listarBitacora, usuariosEnBitacora, reconstruirBitacoraInicial } from "./db.js";
import { signToken, requireAuth, requireAdmin, requireAdminOInventarios, SOLO_NOMINAS } from "./auth.js";
import { odooLogin, odooExecuteKw, fechaLocalMx, sumarDiasISO } from "./odoo.js";
import { ODOO_SUCURSAL_A_CONFIG } from "./odoo-sucursales.js";
import { montarChecador } from "./checador.js";
import { montarChecadorRostro, idRostro } from "./checador-rostro.js";
import { montarVentasSucursales } from "./ventas-sucursales.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 4000;

// Render pone un proxy delante: sin esto, todas las visitas parecerían venir de
// la misma IP y el límite de intentos de login no distinguiría a nadie.
app.set("trust proxy", 1);
app.disable("x-powered-by");

// La plataforma y su API viven en el mismo dominio, así que no hace falta
// permitir que OTROS sitios llamen a la API desde un navegador.
app.use(cors({ origin: false }));

// Cabeceras de seguridad básicas (sin dependencias extra).
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY"); // nadie puede incrustar la plataforma en otra página
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=(self), publickey-credentials-get=(self), publickey-credentials-create=(self)");
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(express.json({ limit: "5mb" }));

// Contraseña para confirmar borrados sensibles (cuadres de Auditoría,
// capturas de Cortes por día). Vive SOLO en la variable de entorno — no hay
// respaldo fijo en el código. Si no está configurada, esas rutas de borrado
// simplemente se bloquean (más abajo) en vez de aceptar una palabra que
// cualquiera con el código pudiera ver.
const AI_CLAVE_BORRAR = process.env.AI_CLAVE_BORRAR;
if (!AI_CLAVE_BORRAR) {
  console.warn(
    "⚠️  Falta AI_CLAVE_BORRAR. Agrégalo a backend/.env (ver .env.example). Sin esto, nadie va a poder borrar cuadres de Auditoría ni capturas de Cortes — es intencional, para no dejar una contraseña fija en el código."
  );
}

// Solo estas colecciones/listas existen — evita crear tablas/uso arbitrario por error.
// SUCURSAL_PERMISOS dice a cuáles puede entrar un usuario tipo "sucursal" y
// hasta dónde:
//   "rw" = puede crear, leer, actualizar Y borrar (solo lo suyo).
//   "co" = puede Crear y leer lo suyo, pero NO editar ni borrar — eso lo
//          corrige el admin (gastos/descuentos/venta app, conteos diarios de
//          inventario).
//   "ro" = solo puede LEER — ni crear, ni editar, ni borrar. Es el caso de
//          los productos a inventariar: la lista la maneja el admin desde
//          Gestión › Inventarios; sucursal solo la ve para capturar su
//          conteo diario. Todas las demás colecciones son solo para "admin".
const SUCURSAL_PERMISOS = {
  gastos_descuentos_sucursal: "co",
  productos_inventario: "ro",
  conteos_diarios_inventario: "co",
  // Registro de asistencia: un documento por sucursal y día (se crea una vez,
  // no se edita; si hay error lo corrige el administrador).
  asistencia_sucursal: "co",
};
const COLLECTIONS = new Set([
  "recepciones", "conteos", "borradores_conteo", "salidas", "cuadres_auditoria",
  ...Object.keys(SUCURSAL_PERMISOS),
  "entradas_inventario", "ajustes_inventario",
  "incidencias_conciliacion", // Control interno › Conciliación: causa / acción / estado por sucursal y día
  "incidencias_conteo",       // Control interno › Conteo de Cortes: incidencias por periodo y control
  "tesoreria_capturas",       // Tesorería: una captura por día con sus movimientos (folio, categoría, ingreso, egreso…)
  "tesoreria_saldo",          // Tesorería: saldo inicial (un solo documento, se pide la primera vez)
  "tesoreria_arqueos",        // Tesorería: arqueos del efectivo físico contra el saldo del sistema
  "nominas_semanas",          // Nóminas: un documento por semana (viernes a jueves) con todos los empleados
  "bancos_cuentas",           // Bancos: cuentas bancarias (banco, nombre, saldo inicial, mapeo de columnas del estado de cuenta)
  "bancos_movimientos",       // Bancos: un documento por cuenta y mes con los movimientos del estado de cuenta
  "proveedores",              // Administración › Proveedores: nombre, días de crédito y número de cuenta
  "cxc_clientes",             // Cuentas por cobrar: clientes (franquicias, sucursales propias, empleados…)
  "ventas_almacen",           // Ventas de almacén: un documento por mes con las ventas importadas del reporte
  "cxc_documentos",           // Cuentas por cobrar: un documento por mes de emisión con sus documentos y abonos
  "cotizaciones_almacen",     // Cotizaciones: solicitudes de compra con varias opciones (tiendas) para comparar precio
  "rh_empleados",             // Capital Humano › Empleados 2026: una ficha por empleado con ID fijo (E001…)
  "rh_nominas",               // Capital Humano › Empleados 2026: un documento por nómina con todos sus renglones (ligados al ID)
  "rh_aguinaldo",             // Capital Humano › Empleados 2026 › Aguinaldo: un documento por año con una fila por empleado
  "dp_investigaciones",       // Compras › Desarrollo de proveedores: un expediente por investigación (INV-0001…) con contactos, cotizaciones, pruebas, bitácora…
  "dp_proveedores",           // Compras › Desarrollo de proveedores: directorio de proveedores reutilizable entre investigaciones
]);
// Desarrollo de proveedores: capturan las cuentas administrativas; NO se borra nada con actividad (solo DUENOS) y
// aprobar/rechazar propuestas es solo de DUENOS (Jesús no autoriza sus propias propuestas).
const DP_COLECCIONES = new Set(["dp_investigaciones", "dp_proveedores"]);
const DP_DECISIONES = new Set(["Aprobada", "Rechazada", "Aprobada por Dirección"]);
async function revisarDecisionDP(req, res) {
  if (req.params.name !== "dp_investigaciones" || DUENOS.has(req.user?.username)) return true;
  const item = req.body || {};
  const previo = req.method === "POST" ? null : await getItem("dp_investigaciones", req.params.id);
  const nuevas = (item.propuestas || []).map((p) => `${p.id}:${p.estado}`);
  const viejas = new Set((previo?.propuestas || []).map((p) => `${p.id}:${p.estado}`));
  const cambio = (item.propuestas || []).some((p) => DP_DECISIONES.has(p.estado) && !viejas.has(`${p.id}:${p.estado}`));
  if (cambio) { res.status(403).json({ error: "Solo quien autoriza puede aprobar o rechazar una propuesta." }); return false; }
  return true;
}
// Empleados y renglones de nómina 2026 (sueldos de todos): SOLO los dueños, para leer y para escribir.
// Cotizaciones: capturan los administradores y Jesús; SOLO los dueños pueden autorizarlas, rechazarlas o reabrirlas
// (cambiar "estado" o "autorizacion"). Mismo criterio que AUTORIZAN_COT en el frontend.
const ESTADO_COT_PEND = "Pendiente de autorización";
async function revisarAutorizacionCotizacion(req, res, previo) {
  const item = req.body || {};
  const estadoNuevo = item.estado || ESTADO_COT_PEND, estadoPrev = previo ? (previo.estado || ESTADO_COT_PEND) : ESTADO_COT_PEND;
  const authNueva = JSON.stringify(item.autorizacion ?? null), authPrev = JSON.stringify(previo?.autorizacion ?? null);
  if ((estadoNuevo !== estadoPrev || authNueva !== authPrev) && !DUENOS.has(req.user?.username)) {
    res.status(403).json({ error: "Solo quien autoriza puede cambiar el estado de una cotización." });
    return false;
  }
  return true;
}
const RH_COLECCIONES = new Set(["rh_empleados", "rh_nominas", "rh_aguinaldo"]);
// Nóminas: mismo acceso que Tesorería (nivel alto y medio). El nivel medio puede capturar y
// guardar borradores, pero no tocar una semana ya finalizada ni borrarla.
const NOMINAS_COLECCIONES = new Set(["nominas_semanas"]);
// Bancos: lo ven y capturan los niveles alto y medio. El nivel medio puede importar y clasificar movimientos, pero no borrar nada.
const BANCOS_COLECCIONES = new Set(["bancos_cuentas", "bancos_movimientos", "cxc_clientes", "cxc_documentos", "proveedores", "ventas_almacen"]); // Bancos, Cuentas por cobrar y Proveedores comparten permisos
// Personal "fuera de sucursal" (oficina, almacén…): se guarda en la misma lista de empleados con
// esta "sucursal" fija, así nunca aparece en la captura de asistencia de ninguna sucursal.
const SUCURSAL_FUERA = "Fuera de sucursal"; // nombre que se usó antes; se sigue reconociendo
const AREAS_PERSONAL = { oficina: "Oficina", almacen: "Almacén", produccion: "Producción" };
// Tesorería: la ven y capturan los niveles alto y medio (administradores y Jesús). Editar o
// borrar lo ya capturado es solo del nivel alto (desde Configuración de cuenta).
const TESORERIA_COLECCIONES = new Set(["tesoreria_capturas", "tesoreria_saldo", "tesoreria_arqueos"]);
const LISTS = new Set(["encargados_tesoreria", "categorias_tesoreria", "subcategorias_tesoreria", "detalles_tesoreria", "nombres_tesoreria", "conceptos_nomina_tesoreria", "conceptos_servicio_tesoreria", "estados_tesoreria", "nombresRecibeEfectivoAI","sucursalesAI", "nombresEntregaAI", "nombresRecibeAI", "terminacionesAI", "responsables_sucursal", "empleados_asistencia", "ruta_cortes", "sucursalesAI_baja", "dp_config"]);
// Listas que un usuario "sucursal" puede LEER (nunca reemplazar/borrar toda
// la lista — eso lo hace el admin desde Gestión). Por ejemplo el catálogo de
// responsables que aparece como selector al capturar un corte.
const SUCURSAL_LISTS_RO = new Set(["responsables_sucursal", "empleados_asistencia"]);
// Datos de nómina: solo admin (y la propia sucursal para lo suyo). Los roles
// "inventarios" y "auditor" NO los ven, aunque sí lean el resto.
const SOLO_ADMIN_Y_SUCURSAL = new Set(["asistencia_sucursal", "empleados_asistencia", "incidencias_conciliacion", "incidencias_conteo"]);
// Estatus válidos de asistencia — mismos que el menú de la hoja de Excel.
const ESTATUS_ASISTENCIA = new Set(["Asistió", "Retardo", "Falta", "Descanso", "Vacaciones", "Permiso", "Pendiente"]);
const ESTATUS_CON_HORAS = new Set(["Asistió", "Retardo"]);
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
// Listas donde, además de leer, un usuario "sucursal" puede AGREGAR un valor
// nuevo (nunca quitar ni reemplazar la lista completa) — usan la ruta
// dedicada POST /api/lists/:name/agregar, no el PUT normal (que sigue
// siendo solo-admin).
const SUCURSAL_LISTS_AGREGAR = new Set([]); // las sucursales ya no agregan nombres: el personal se da de alta en Configuración de cuenta (admin/rrhh)

function checkCollection(req, res, next) {
  if (!COLLECTIONS.has(req.params.name)) return res.status(404).json({ error: "Colección no reconocida" });
  next();
}
function checkList(req, res, next) {
  if (!LISTS.has(req.params.name)) return res.status(404).json({ error: "Lista no reconocida" });
  next();
}
// Rol "inventarios" (p. ej. el encargado de inventarios): ve todo lo que ve un
// admin en la plataforma pero SOLO puede escribir en lo de Inventarios y en los
// cuadres de Auditoría. Las listas de configuración las puede leer, no cambiar.
//   • "inventarios": Inventarios + cuadres de Auditoría.
//   • "auditor": lo de Cortes (recepción, conteo, entrega de efectivo) — NO los
//     cuadres de Auditoría ni nada de Inventarios.
const ESCRITURA_POR_ROL = {
  inventarios: new Set(["cuadres_auditoria", "conteos_diarios_inventario", "productos_inventario", "entradas_inventario", "ajustes_inventario"]),
  auditor: new Set(["recepciones", "conteos", "borradores_conteo", "salidas"]),
  // Recursos Humanos: NO escribe en ninguna colección de las de arriba (en
  // Inventarios solo mira). Lo único que puede hacer además de leer es borrar un
  // día de asistencia por error desde Nómina sucursales (ver checkCollectionRole).
  rrhh: new Set(),
};
// Lo único que el rol "rrhh" puede LEER: Nómina sucursales (asistencia y su
// personal) e Inventarios. No ve Cortes, auditorías ni nada más.
const LECTURA_RRHH_COLECCIONES = new Set(["asistencia_sucursal", "conteos_diarios_inventario", "productos_inventario", "entradas_inventario", "ajustes_inventario"]);
const LECTURA_RRHH_LISTAS = new Set(["empleados_asistencia", "sucursalesAI"]);

function checkListRole(req, res, next) {
  if (req.user.role === "admin") return next();
  if (req.user.role === "rrhh") {
    if (req.method === "GET" && LECTURA_RRHH_LISTAS.has(req.params.name)) return next();
    return res.status(403).json({ error: "No tienes permiso para esto" });
  }
  if (SOLO_ADMIN_Y_SUCURSAL.has(req.params.name) && req.user.role !== "sucursal") return res.status(403).json({ error: "No tienes permiso para esto" });
  if (ESCRITURA_POR_ROL[req.user.role] && req.method === "GET") return next();
  if (req.user.role === "sucursal" && SUCURSAL_LISTS_RO.has(req.params.name)) return next();
  return res.status(403).json({ error: "No tienes permiso para esto" });
}

// Un usuario "sucursal" SOLO puede tocar lo que esté en SUCURSAL_PERMISOS —
// cualquier otra colección le regresa 403, sin importar lo que pida el
// frontend. Esto es lo que hace la restricción real (no solo ocultar
// botones en la pantalla).
// SOLO_NOMINAS (auth.js): cuentas de nivel bajo que solo usan Nóminas, con los permisos del nivel medio dentro de Nóminas.
function checkCollectionRole(req, res, next) {
  if (DP_COLECCIONES.has(req.params.name)) {
    if (req.user.role !== "admin") return res.status(403).json({ error: "No tienes permiso para esto" });
    if (req.method === "DELETE" && !DUENOS.has(req.user?.username)) return res.status(403).json({ error: "Los registros con actividad no se eliminan." });
    if (req.method === "GET" || req.method === "DELETE") return next();
    revisarDecisionDP(req, res).then((ok) => { if (ok) next(); }).catch(() => res.status(500).json({ error: "Error del servidor" }));
    return;
  }
  if (RH_COLECCIONES.has(req.params.name)) {
    if (req.user.role !== "admin" || !DUENOS.has(req.user?.username)) return res.status(403).json({ error: "No tienes permiso para esto" });
    return next();
  }
  if (NOMINAS_COLECCIONES.has(req.params.name)) {
    const u = req.user?.username;
    const denegar = () => res.status(403).json({ error: "No tienes permiso para esto" });
    if (req.user.role !== "admin" || !(DUENOS.has(u) || u === "jesus_segura" || SOLO_NOMINAS.has(u))) return denegar();
    if (DUENOS.has(u)) return next();
    if (req.method === "GET") return next();
    if (req.method === "DELETE") return denegar();
    // Nivel medio: crear una semana nueva (POST) o seguir editando un borrador (PUT); nunca una finalizada.
    const id = req.method === "POST" ? req.body?.id : req.params.id;
    getItem(req.params.name, id)
      .then((ya) => {
        if (req.method === "POST") return ya ? res.status(409).json({ error: "Esa semana ya existe." }) : next();
        return ya && ya.finalizado ? denegar() : next();
      })
      .catch(() => res.status(500).json({ error: "Error del servidor" }));
    return;
  }
  if (BANCOS_COLECCIONES.has(req.params.name)) {
    const u = req.user?.username;
    if (req.user.role !== "admin" || !(DUENOS.has(u) || u === "jesus_segura")) return res.status(403).json({ error: "No tienes permiso para esto" });
    if (req.method === "DELETE" && !DUENOS.has(u)) return res.status(403).json({ error: "No tienes permiso para esto" });
    return next();
  }
  if (TESORERIA_COLECCIONES.has(req.params.name)) {
    const u = req.user?.username;
    const denegar = () => res.status(403).json({ error: "No tienes permiso para esto" });
    if (req.user.role !== "admin" || !(DUENOS.has(u) || u === "jesus_segura")) return denegar();
    // Capturas "en proceso" (borradores): el nivel medio también puede seguir guardándolas, finalizarlas o descartarlas.
    // Una captura ya finalizada solo la cambia el nivel alto.
    if ((req.method === "PUT" || req.method === "DELETE") && req.params.name === "tesoreria_capturas" && !DUENOS.has(u)) {
      getItem(req.params.name, req.params.id)
        .then((ya) => ((ya && ya.estado === "proceso") || (!ya && req.method === "PUT" && req.body?.estado === "proceso") ? next() : denegar()))
        .catch(() => res.status(500).json({ error: "Error del servidor" }));
      return;
    }
    // Nivel medio puede completar una sola vez los folios iniciales en el documento del saldo (si aún no los tiene).
    if (req.method === "PUT" && req.params.name === "tesoreria_saldo" && !DUENOS.has(u)) {
      getItem(req.params.name, req.params.id)
        .then((ya) => (ya && ya.folioIngreso == null && req.body?.folioIngreso != null && Number(req.body?.monto) === Number(ya.monto) ? next() : denegar()))
        .catch(() => res.status(500).json({ error: "Error del servidor" }));
      return;
    }
    if (req.method !== "GET" && req.method !== "POST" && !DUENOS.has(u)) return denegar();
    // El saldo inicial se captura una sola vez; cambiarlo después es del nivel alto.
    if (req.method === "POST" && req.params.name === "tesoreria_saldo" && !DUENOS.has(u)) {
      getItem(req.params.name, req.body?.id)
        .then((ya) => (ya ? res.status(409).json({ error: "El saldo inicial ya está capturado." }) : next()))
        .catch(() => res.status(500).json({ error: "Error del servidor" }));
      return;
    }
    return next();
  }
  if (req.user.role === "admin") return next();
  if (req.user.role === "rrhh") {
    const lee = req.method === "GET" && LECTURA_RRHH_COLECCIONES.has(req.params.name);
    const borraAsistencia = req.method === "DELETE" && req.params.name === "asistencia_sucursal";
    if (lee || borraAsistencia) return next();
    return res.status(403).json({ error: "No tienes permiso para esto" });
  }
  if (SOLO_ADMIN_Y_SUCURSAL.has(req.params.name) && req.user.role !== "sucursal") return res.status(403).json({ error: "No tienes permiso para esto" });
  if (ESCRITURA_POR_ROL[req.user.role]) {
    if (req.method === "GET" || ESCRITURA_POR_ROL[req.user.role].has(req.params.name)) return next();
    return res.status(403).json({ error: "No tienes permiso para esto" });
  }
  if (req.user.role === "sucursal" && SUCURSAL_PERMISOS[req.params.name]) return next();
  return res.status(403).json({ error: "No tienes permiso para esto" });
}

// Envuelve cada ruta async para que un error no tumbe el servidor —
// responde 500 con el mensaje en vez de dejar la petición colgada.
const asyncRoute = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(err);
  // El detalle del error se queda en el log del servidor; al navegador no se
  // le manda (podría revelar cómo está armado por dentro).
  res.status(500).json({ error: "Error del servidor" });
});

// ---- Límite de intentos de login (frena adivinar contraseñas) ----
// Máximo 8 fallos por IP+usuario cada 15 min, y 40 fallos por IP en el mismo
// lapso. Se guarda en memoria: suficiente para un solo servidor.
const VENTANA_LOGIN_MS = 15 * 60 * 1000;
const fallosLogin = new Map(); // clave -> [timestamps]
function fallosRecientes(clave) {
  const ahora = Date.now();
  const lista = (fallosLogin.get(clave) || []).filter((t) => ahora - t < VENTANA_LOGIN_MS);
  if (lista.length) fallosLogin.set(clave, lista); else fallosLogin.delete(clave);
  return lista;
}
function registrarFallo(clave) { const l = fallosRecientes(clave); l.push(Date.now()); fallosLogin.set(clave, l); }
setInterval(() => { for (const k of [...fallosLogin.keys()]) fallosRecientes(k); }, VENTANA_LOGIN_MS).unref();
// Hash de mentira para que "usuario que no existe" tarde lo mismo que uno real.
const HASH_FALSO = bcrypt.hashSync("no-es-una-contraseña-real", 10);

// Segundos sin actividad tras los cuales una sesión ya no cuenta como abierta.
const VENTANA_SESION_SEG = 180;

// ---- Login: recibe usuario/contraseña, regresa un token si son correctos ----
app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "Falta usuario o contraseña" });
  if (typeof username !== "string" || typeof password !== "string" || username.length > 100 || password.length > 200) {
    return res.status(400).json({ error: "Usuario o contraseña incorrectos" });
  }
  const claveIpUsuario = `${req.ip}|${username.toLowerCase()}`;
  const claveIp = `ip|${req.ip}`;
  if (fallosRecientes(claveIpUsuario).length >= 8 || fallosRecientes(claveIp).length >= 40) {
    return res.status(429).json({ error: "Demasiados intentos. Espera unos 15 minutos e inténtalo de nuevo." });
  }
  const user = await getUserByUsername(username);
  const ok = await bcrypt.compare(password, user ? user.password_hash : HASH_FALSO);
  if (!user || !ok) {
    registrarFallo(claveIpUsuario);
    registrarFallo(claveIp);
    return res.status(401).json({ error: "Usuario o contraseña incorrectos" });
  }
  // Una sola sesión abierta por cuenta: si ya hay una viva (con actividad en los
  // últimos VENTANA_SESION_SEG segundos), no se deja abrir otra hasta que se
  // cierre esa — o pasen unos minutos sin señal de ella (ventana cerrada, equipo
  // apagado, sin internet).
  const sid = randomUUID();
  const abierta = await abrirSesion({ username: user.username, sid, role: user.role, sucursal: user.sucursal, ip: req.ip, ventanaSeg: VENTANA_SESION_SEG });
  if (!abierta) {
    return res.status(409).json({ error: "Esta cuenta ya tiene una sesión abierta en otro dispositivo o ventana. Ciérrala primero; si ya la cerraste sin usar \"Cerrar sesión\", espera unos 3 minutos e inténtalo de nuevo." });
  }
  res.json({ token: signToken(user, sid), username: user.username, role: user.role, sucursal: user.sucursal, preferencias: user.preferencias || {} });
}));

// Latido: la pantalla lo manda cada 30 s mientras está abierta. Así la sesión
// cuenta como "en línea"; cuando dejan de llegar (se cerró la ventana o se
// apagó el equipo) la cuenta se libera sola a los pocos minutos.
app.post("/api/auth/heartbeat", requireAuth, (req, res) => res.json({ ok: true }));

// Cierre de sesión voluntario: libera la cuenta al instante.
app.post("/api/auth/logout", requireAuth, asyncRoute(async (req, res) => {
  await cerrarSesion(req.user.username, req.user.sid);
  res.json({ ok: true });
}));

// ---- Usuarios conectados (solo para el dueño de la plataforma) ----
// El permiso se comprueba aquí, en el servidor, por nombre de usuario — el
// botón en pantalla es solo comodidad.
const SUPERADMIN = process.env.SUPERADMIN_USERNAME || "administrador_ricardo";
// Cuentas "dueño": administrador_ricardo y administrador_ramiro tienen los mismos permisos.
const DUENOS = new Set([SUPERADMIN, "administrador_ricardo", "administrador_ramiro", "administrador_carlos", "administrador_mateo"]);
function requireSuperAdmin(req, res, next) {
  if (!DUENOS.has(req.user?.username)) return res.status(403).json({ error: "No tienes permiso para esto" });
  next();
}
app.get("/api/admin/sesiones", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const sesiones = await listarSesiones(VENTANA_SESION_SEG);
  res.json(sesiones.map((s) => ({ ...s, enLinea: s.segundos < 90 })));
}));
app.post("/api/admin/sesiones/:username/cerrar", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  if (req.params.username === req.user.username) return res.status(400).json({ error: "Para cerrar tu propia sesión usa \"Cerrar sesión\"." });
  await cerrarSesion(req.params.username);
  res.json({ ok: true });
}));

// Carga inicial de empleados y renglones de nómina 2026 (nóminas 1 a 48) desde backend/seed/.
// Solo dueños. Nunca pisa lo que ya existe: si una ficha o una nómina ya está guardada se salta,
// así lo que se haya corregido a mano en la plataforma no se pierde si se vuelve a pulsar.
app.post("/api/admin/rh/cargar-2026", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const leer = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "seed", n), "utf8"));
  const empleados = leer("rh_empleados_2026.json");
  const renglones = leer("rh_renglones_2026.json");
  let nuevosEmp = 0, nuevasNom = 0;
  for (const e of empleados) {
    if (await getItem("rh_empleados", e.id)) continue;
    await upsertItem("rh_empleados", e.id, { ...e, ingresoConfirmado: "", horario: "", fechaBaja: "", motivoBaja: "", notas: "", creadoPor: req.user.username, creadoEn: new Date().toISOString() });
    nuevosEmp++;
  }
  const porNomina = new Map();
  for (const r of renglones) { if (!porNomina.has(r.nomina)) porNomina.set(r.nomina, []); porNomina.get(r.nomina).push(r); }
  for (const [n, rens] of [...porNomina.entries()].sort((a, b) => a[0] - b[0])) {
    const id = `N${String(n).padStart(2, "0")}`;
    if (await getItem("rh_nominas", id)) continue;
    await upsertItem("rh_nominas", id, { id, nomina: n, desde: rens[0].desde, hasta: rens[0].hasta, renglones: rens });
    nuevasNom++;
  }
  await registrarBitacora({ usuario: req.user.username, rol: req.user.role, accion: "crear", coleccion: "rh_empleados", itemId: "carga-2026", resumen: `Carga inicial 2026: ${nuevosEmp} empleados y ${nuevasNom} nóminas`, cambios: null }).catch(() => {});
  res.json({ empleadosNuevos: nuevosEmp, nominasNuevas: nuevasNom, empleadosTotal: empleados.length, nominasTotal: porNomina.size });
}));

// Pasa los empleados de rh_empleados a la lista de Alta de personal (empleados_asistencia): nombre completo,
// puesto, sucursal (o Oficina / Almacén / Producción) y sueldo base semanal. Lo demás (apellidos separados,
// horario, días) se completa después. No duplica: si el nombre ya está dado de alta solo le liga el ID.
// Las sucursales de las nóminas se emparejan con las de la plataforma; las que no se reconozcan se devuelven
// en "sinMapa" (409) para que el dueño elija a cuál corresponde y se vuelva a enviar con "mapa".
const NORM_RH = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const AREA_A_TIPO_RH = { OFICINA: "oficina", ALMACEN: "almacen", PRODUCCION: "produccion" };
const ALIAS_SUC_RH = { PUENTES: "LAS PUENTES", REPUBLICA: "REPUBLICA MEXICANA", WALMART: "WALMART SAN SEBASTIAN", CADEREYTA: "SORIANA CADEREYTA", "MONTES BERNESES": "BERNESES", JUAREZ: "JUAREZ CENTRO", ESCOBEDO: "ESCOBEDO LINEAL", COLON: "COLON CENTRO", "APODACA 2": "S APODACA 2", "APODACA 3": "S APODACA 3" };
const TITULO_RH = (s) => String(s || "").toLowerCase().replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toUpperCase()).replace(/\s(De|Del|La|Las|Los|Y)(?=\s)/g, (m) => m.toLowerCase());
app.post("/api/admin/rh/alta-personal", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const emps = (await listCollection("rh_empleados")).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!emps.length) return res.status(400).json({ error: "Primero carga los empleados 2026." });
  const sucs = (Array.isArray(await getList("sucursalesAI")) ? await getList("sucursalesAI") : []).filter((s) => typeof s === "string");
  const porNorm = new Map(sucs.map((s) => [NORM_RH(s), s]));
  const mapaUsuario = req.body?.mapa && typeof req.body.mapa === "object" ? req.body.mapa : {};
  const destinoDe = (area) => {
    if (AREA_A_TIPO_RH[area]) return { tipo: AREA_A_TIPO_RH[area], sucursal: AREAS_PERSONAL[AREA_A_TIPO_RH[area]] };
    const elegido = mapaUsuario[area];
    if (typeof elegido === "string" && sucs.includes(elegido)) return { tipo: "sucursal", sucursal: elegido };
    const directo = porNorm.get(NORM_RH(area)) || porNorm.get(ALIAS_SUC_RH[area] || "");
    return directo ? { tipo: "sucursal", sucursal: directo } : null;
  };
  const sinMapa = [...new Set(emps.filter((e) => !e.enAltaPersonal && !destinoDe(e.area)).map((e) => e.area))].sort();
  if (sinMapa.length) return res.status(409).json({ error: "Hay sucursales que no se reconocen.", sinMapa, sucursales: sucs });
  const lista = Array.isArray(await getList("empleados_asistencia")) ? await getList("empleados_asistencia") : [];
  let nuevos = 0, yaEstaban = 0, bajas = 0, sinSueldo = 0;
  for (const e of emps) {
    if (e.enAltaPersonal) continue;
    const d = destinoDe(e.area);
    const nombre = TITULO_RH(e.nombre);
    const existente = lista.find((x) => x && !x.rhId && NORM_RH(x.nombre) === NORM_RH(e.nombre) && x.sucursal === d.sucursal);
    if (existente) { existente.rhId = e.id; yaEstaban++; }
    else {
      const baja = e.estatus === "revisar baja" || e.estatus === "baja";
      const fechaBaja = baja ? (e.fechaBaja || e.ultimoDiaConHoras || "") : "";
      const reg = { nombre, puesto: TITULO_RH(e.cargo), sucursal: d.sucursal, tipo: d.tipo, rhId: e.id, fechaAlta: e.ingresoConfirmado || e.primerDiaConHoras || new Date().toISOString().slice(0, 10) };
      if (typeof e.sueldoBase === "number") reg.sueldoSemanal = Math.round(e.sueldoBase * 100) / 100; else sinSueldo++;
      if (fechaBaja) { reg.fechaBaja = fechaBaja; reg.motivoBaja = "otro"; bajas++; }
      lista.push(reg); nuevos++;
    }
    await upsertItem("rh_empleados", e.id, { ...e, enAltaPersonal: true });
  }
  await setList("empleados_asistencia", lista);
  await registrarBitacora({ usuario: req.user.username, rol: req.user.role, accion: "crear", coleccion: "lista:empleados_asistencia", itemId: "empleados_asistencia", resumen: `Alta de personal desde nóminas 2026: ${nuevos} nuevos (${bajas} como baja), ${yaEstaban} ya estaban` }).catch(() => {});
  res.json({ nuevos, yaEstaban, bajas, sinSueldo });
}));

// Aguinaldo 2026: carga las filas del archivo de la empresa ya validadas contra las nóminas. No pisa si ya existe.
app.post("/api/admin/rh/cargar-aguinaldo", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  if (!req.body?.reemplazar && await getItem("rh_aguinaldo", "2026")) return res.json({ yaExistia: true });
  const filas = JSON.parse(fs.readFileSync(path.join(__dirname, "seed", "rh_aguinaldo_2026.json"), "utf8"));
  await upsertItem("rh_aguinaldo", "2026", { id: "2026", anio: 2026, filas, creadoPor: req.user.username, creadoEn: new Date().toISOString() });
  res.json({ yaExistia: false, filas: filas.length });
}));

// Limpieza única: quita de Alta de personal las 9 personas que se dieron de alta a mano como prueba (tienen
// horario capturado y su nombre está en esta lista). Si alguna ya estaba ligada a una ficha de nómina, esa ficha
// vuelve a quedar "pendiente de alta" para que "Dar de alta en Alta de personal" la cree limpia desde las nóminas.
const PRUEBAS_ALTA_RH = ["ALVARO FLORES PEREZ", "JUAN RAMOS FLORES", "CESAR CANTU SOLIS", "IRMA VALENTINA RAMIREZ ALVARADO", "ELIAS MORENO MORENO", "JESUS ALEJANDRO SEGURA SOLDEVILLA", "JESUS SEGURA SOLDEVILLA", "KATHIA EVELIN VILLACANA RUIZ", "CLAUDIA ELIZABETH MARTINEZ MORENO"];
app.post("/api/admin/rh/quitar-pruebas", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const lista = Array.isArray(await getList("empleados_asistencia")) ? await getList("empleados_asistencia") : [];
  const quitar = lista.filter((e) => e && e.horaEntrada && PRUEBAS_ALTA_RH.includes(NORM_RH(e.nombre)));
  const nueva = lista.filter((e) => !quitar.includes(e));
  await setList("empleados_asistencia", nueva);
  let reabiertos = 0;
  for (const e of quitar) {
    if (!e.rhId) continue;
    const ficha = await getItem("rh_empleados", e.rhId);
    if (ficha) { await upsertItem("rh_empleados", e.rhId, { ...ficha, enAltaPersonal: false }); reabiertos++; }
  }
  await registrarBitacora({ usuario: req.user.username, rol: req.user.role, accion: "borrar", coleccion: "lista:empleados_asistencia", itemId: "empleados_asistencia", resumen: `Quitó ${quitar.length} altas de prueba: ${quitar.map((e) => `${e.nombre} (${e.sucursal})`).join("; ")}` }).catch(() => {});
  res.json({ quitados: quitar.map((e) => `${e.nombre} · ${e.sucursal}`), reabiertos });
}));

// Bitácora de cambios: quién creó, editó o eliminó qué y cuándo. Solo dueños.
app.get("/api/admin/bitacora", requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const { desde, hasta, usuario, q } = req.query;
  const f = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const { total, filas } = await listarBitacora({
    desde: f(desde), hasta: f(hasta), usuario: typeof usuario === "string" && usuario ? usuario.slice(0, 100) : null,
    q: typeof q === "string" && q.trim() ? q.trim().slice(0, 100) : null, limit: req.query.limit, offset: req.query.offset,
  });
  res.json({
    total,
    usuarios: await usuariosEnBitacora(),
    filas: filas.map((r) => ({ id: r.id, ts: r.ts, usuario: r.usuario, rol: r.rol, accion: r.accion, modulo: ETIQUETA_COLECCION[r.coleccion] || (r.coleccion.startsWith("lista:") ? "Listas y catálogos" : r.coleccion), resumen: r.resumen })),
  });
}));

// Sesión actual — sirve para refrescar (por ejemplo) las preferencias de
// personalización guardadas en otro dispositivo, sin tener que volver a
// iniciar sesión.
app.get("/api/auth/me", requireAuth, asyncRoute(async (req, res) => {
  const user = await getUserByUsername(req.user.username);
  if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
  res.json({ username: user.username, role: user.role, sucursal: user.sucursal, preferencias: user.preferencias || {} });
}));

// Preferencias de personalización (tema, tipografía, fondo, densidad) —
// cada quien guarda las suyas, ligadas a su propia cuenta.
app.put("/api/auth/preferencias", requireAuth, asyncRoute(async (req, res) => {
  if (typeof req.body !== "object" || req.body == null || Array.isArray(req.body)) {
    return res.status(400).json({ error: "Se esperaba un objeto de preferencias" });
  }
  const preferencias = await updatePreferencias(req.user.sub, req.body);
  res.json({ preferencias });
}));

// Valida un día de asistencia: un solo documento por sucursal + fecha, con un
// renglón por empleado (estatus válido; Asistió/Retardo traen entrada y salida).
const ESTATUS_MANUALES_SUCURSAL = new Set(["Falta", "Descanso", "Permiso", "Vacaciones"]);
const TOLERANCIA_RETARDO_MIN = 10;
const aMinutos = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
// "Asistió" o "Retardo" según la hora de entrada contra el horario del empleado.
// Retardo = llegó tarde o salió antes del horario (más de la tolerancia).
function estatusPorHorario(emp, entrada, salida) {
  if (!emp || !emp.horaEntrada || !HORA_RE.test(emp.horaEntrada) || !HORA_RE.test(entrada || "")) return "Asistió";
  const dif = (a, b) => { let d = aMinutos(a) - aMinutos(b); if (d > 720) d -= 1440; else if (d < -720) d += 1440; return d; };
  if (dif(entrada, emp.horaEntrada) > TOLERANCIA_RETARDO_MIN) return "Retardo";
  if (emp.horaSalida && HORA_RE.test(emp.horaSalida) && HORA_RE.test(salida || "") && dif(emp.horaSalida, salida) > TOLERANCIA_RETARDO_MIN) return "Retardo";
  return "Asistió";
}
async function empleadosDeSucursal(sucursal) {
  const data = await getList("empleados_asistencia");
  return (Array.isArray(data) ? data : []).filter((e) => e && e.sucursal === sucursal);
}

// Valida un día de asistencia: un solo documento por sucursal + fecha, con un
// renglón por empleado. La sucursal captura horas (el sistema pone Asistió o
// Retardo según el horario) o un estatus manual (Falta, Descanso, Permiso,
// Vacaciones) sin horas.
async function validarAsistencia(item, sucursal) {
  if (typeof item.fecha !== "string" || !FECHA_RE.test(item.fecha)) return "Fecha inválida";
  if (item.id !== `asist|${sucursal}|${item.fecha}`) return "Identificador inválido";
  if (!Array.isArray(item.registros) || item.registros.length === 0 || item.registros.length > 200) return "No hay registros que guardar";
  const emps = await empleadosDeSucursal(sucursal);
  const vistos = new Set();
  for (const r of item.registros) {
    if (!r || typeof r.empleado !== "string" || !r.empleado.trim() || r.empleado.length > 120) return "Empleado inválido";
    if (vistos.has(r.empleado)) return "Empleado repetido";
    vistos.add(r.empleado);
    if (!ESTATUS_ASISTENCIA.has(r.estatus)) return `Estatus inválido para ${r.empleado}`;
    if (r.estatus !== "Asistió" && r.estatus !== "Retardo" && r.estatus !== "Pendiente" && !ESTATUS_MANUALES_SUCURSAL.has(r.estatus)) return `Estatus no permitido para ${r.empleado}`;
    if (r.estatus === "Asistió" || r.estatus === "Retardo") {
      if (!HORA_RE.test(r.entrada || "") || !HORA_RE.test(r.salida || "")) return `Falta hora de entrada o salida de ${r.empleado}`;
      r.estatus = estatusPorHorario(emps.find((e) => e.nombre === r.empleado), r.entrada, r.salida);
    } else {
      r.entrada = ""; r.salida = "";
    }
  }
  return null;
}

// Vista previa para la sucursal: qué estatus (Asistió/Retardo) saldría con las horas capturadas.
app.post("/api/asistencia/previa", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "sucursal") return res.status(403).json({ error: "Solo sucursales" });
  const regs = Array.isArray(req.body && req.body.registros) ? req.body.registros.slice(0, 200) : [];
  const emps = await empleadosDeSucursal(req.user.sucursal);
  const out = {};
  regs.forEach((r) => { if (r && typeof r.empleado === "string") out[r.empleado] = estatusPorHorario(emps.find((e) => e.nombre === r.empleado), r.entrada, r.salida); });
  res.json(out);
}));

// ---- Colecciones (arreglos de objetos con id) ----
// requireAuth primero (¿hay sesión?), luego checkCollection (¿existe?), luego
// checkCollectionRole (¿le toca a este usuario?).
// Colecciones donde TODAS las sucursales ven exactamente lo mismo (no se
// filtra por la sucursal del usuario) — por ahora solo el catálogo de
// productos de Inventarios, que es un solo catálogo compartido, no uno por
// sucursal.
const COLECCIONES_GLOBALES = new Set(["productos_inventario"]);

// ---- Bitácora de cambios (quién hizo qué y cuándo). Nunca debe tumbar una petición: si falla, solo se avisa en el log. ----
const ETIQUETA_COLECCION = {
  dp_investigaciones: "Compras · Investigaciones de proveedores", dp_proveedores: "Compras · Directorio de proveedores",
  recepciones: "Cortes · Recepciones", conteos: "Cortes · Conteos", salidas: "Cortes · Entrega de efectivo", cuadres_auditoria: "Auditoría · Cuadres",
  gastos_descuentos_sucursal: "Sucursal · Gastos y descuentos", productos_inventario: "Inventarios · Productos", conteos_diarios_inventario: "Inventarios · Conteos diarios",
  asistencia_sucursal: "Nómina sucursales · Asistencia", entradas_inventario: "Inventarios · Entradas", ajustes_inventario: "Inventarios · Ajustes",
  incidencias_conciliacion: "Control interno · Conciliación", incidencias_conteo: "Control interno · Conteo de Cortes",
  tesoreria_capturas: "Tesorería · Capturas", tesoreria_saldo: "Tesorería · Saldo y folios", tesoreria_arqueos: "Tesorería · Arqueos",
  nominas_semanas: "Nóminas · Semanas", bancos_cuentas: "Bancos · Cuentas", bancos_movimientos: "Bancos · Movimientos", proveedores: "Proveedores",
  cxc_clientes: "Clientes", ventas_almacen: "Ventas de almacén", cxc_documentos: "Cuentas por cobrar · Documentos", cotizaciones_almacen: "Cotizaciones",
  rh_empleados: "Capital Humano · Empleados 2026", rh_nominas: "Capital Humano · Renglones de nómina 2026", rh_aguinaldo: "Capital Humano · Aguinaldo",
};
const IGNORAR_BITACORA = new Set(["borradores_conteo", "rh_nominas"]); // borradores que se guardan solos cada pocos segundos: harían ruido
const IGNORAR_CAMPOS_BITACORA = new Set(["editadoPor", "editadoEn", "creadoEn", "creadoPor", "capturadoPor"]);
const cortoBit = (v) => { const t = v == null || v === "" ? "vacío" : String(v); return t.length > 40 ? `${t.slice(0, 40)}…` : t; };
function etiquetaItem(it) {
  if (!it || typeof it !== "object") return "";
  const partes = [];
  for (const k of ["nombre", "cliente", "banco", "folio", "fecha", "mes", "sucursal", "id"]) {
    if (it[k] != null && typeof it[k] !== "object" && String(it[k]).trim()) partes.push(String(it[k]).slice(0, 50));
    if (partes.length >= 2) break;
  }
  return partes.join(" · ");
}
function difArregloBit(x, y) {
  x = Array.isArray(x) ? x : []; y = Array.isArray(y) ? y : [];
  const conId = (l) => l.every((e) => e && typeof e === "object" && e.id != null);
  if (!conId(x) || !conId(y)) return `${x.length} → ${y.length} elementos`;
  const mx = new Map(x.map((e) => [String(e.id), e])), my = new Map(y.map((e) => [String(e.id), e]));
  let nuevos = 0, quitados = 0, modificados = 0; const sub = [];
  for (const [id, e] of my) {
    if (!mx.has(id)) nuevos++;
    else if (JSON.stringify(mx.get(id)) !== JSON.stringify(e)) { modificados++; if (sub.length < 2) sub.push(...difItemsBit(mx.get(id), e).detalle.slice(0, 2)); }
  }
  for (const id of mx.keys()) if (!my.has(id)) quitados++;
  const partes = [];
  if (nuevos) partes.push(`+${nuevos}`);
  if (quitados) partes.push(`−${quitados}`);
  if (modificados) partes.push(`${modificados} modificado${modificados === 1 ? "" : "s"}${sub.length ? ` (${sub.join("; ")})` : ""}`);
  return partes.join(", ");
}
function difItemsBit(a, b) {
  const campos = [], detalle = [];
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (IGNORAR_CAMPOS_BITACORA.has(k)) continue;
    const x = a ? a[k] : undefined, y = b ? b[k] : undefined;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    campos.push(k);
    if (Array.isArray(x) || Array.isArray(y)) { const r = difArregloBit(x, y); if (r) detalle.push(`${k}: ${r}`); }
    else if ((x == null || typeof x !== "object") && (y == null || typeof y !== "object")) detalle.push(`${k}: ${cortoBit(x)} → ${cortoBit(y)}`);
  }
  return { campos, detalle };
}
async function anotarCambio(req, accion, coleccion, itemId, viejo, nuevo, extra) {
  try {
    if (IGNORAR_BITACORA.has(coleccion)) return;
    let resumen, cambios = null;
    if (accion === "editar") {
      const d = difItemsBit(viejo, nuevo);
      if (!d.campos.length) return; // se guardó igual que estaba: no es un cambio
      resumen = `${etiquetaItem(nuevo) || itemId}: ${d.detalle.length ? d.detalle.join("; ") : d.campos.join(", ")}`;
      cambios = { campos: d.campos, detalle: d.detalle.slice(0, 8) };
    } else if (accion === "crear") resumen = `Nuevo: ${etiquetaItem(nuevo) || itemId}`;
    else resumen = `${extra || `Eliminó: ${etiquetaItem(viejo) || itemId}`}`;
    await registrarBitacora({ usuario: req.user.username, rol: req.user.role, accion, coleccion, itemId, resumen, cambios });
  } catch (e) { console.error("Bitácora:", e.message); }
}

app.get("/api/collections/:name", requireAuth, checkCollection, checkCollectionRole, asyncRoute(async (req, res) => {
  let items = await listCollection(req.params.name);
  // Un usuario de sucursal solo ve lo de SU sucursal, aunque en la base de
  // datos haya de todas — el filtro se hace aquí, no confiamos en el frontend.
  if (req.user.role === "sucursal" && !COLECCIONES_GLOBALES.has(req.params.name)) {
    items = items.filter((it) => it.sucursal === req.user.sucursal);
  }
  res.json(items);
}));

app.post("/api/collections/:name", requireAuth, checkCollection, checkCollectionRole, asyncRoute(async (req, res) => {
  const item = req.body;
  if (item == null || item.id == null) return res.status(400).json({ error: "El item necesita un id" });
  if (req.params.name === "salidas" && item.estado === "anulado") return res.status(403).json({ error: "Una entrega nueva no se puede crear anulada." });
  if (req.params.name === "cotizaciones_almacen" && !(await revisarAutorizacionCotizacion(req, res, await getItem("cotizaciones_almacen", item.id)))) return;
  if (req.user.role === "sucursal") {
    if (SUCURSAL_PERMISOS[req.params.name] === "ro") return res.status(403).json({ error: "No puedes agregar esto — pídele a tu administrador." });
    item.sucursal = req.user.sucursal; // no puede capturar a nombre de otra sucursal
    item.capturadoPor = req.user.username;
    // "co" = solo crear: nunca se puede sobrescribir algo que ya existe.
    if (await getItem(req.params.name, item.id)) return res.status(409).json({ error: "Eso ya fue capturado — pídele a tu administrador que lo corrija." });
    if (req.params.name === "asistencia_sucursal") {
      const err = await validarAsistencia(item, req.user.sucursal);
      if (err) return res.status(400).json({ error: err });
    }
  }
  const previo = IGNORAR_BITACORA.has(req.params.name) ? null : await getItem(req.params.name, item.id);
  await upsertItem(req.params.name, item.id, item);
  await anotarCambio(req, previo ? "editar" : "crear", req.params.name, item.id, previo, item);
  res.status(201).json(item);
}));

app.put("/api/collections/:name/:id", requireAuth, checkCollection, checkCollectionRole, asyncRoute(async (req, res) => {
  const item = req.body;
  if (req.user.role === "sucursal") {
    if (SUCURSAL_PERMISOS[req.params.name] !== "rw") return res.status(403).json({ error: "No puedes editar esto — pídele a tu administrador que lo corrija." });
    const existente = await getItem(req.params.name, req.params.id);
    if (existente && existente.sucursal !== req.user.sucursal) return res.status(403).json({ error: "No tienes permiso para esto" });
    item.sucursal = req.user.sucursal;
    item.capturadoPor = req.user.username;
  }
  if (req.params.name === "cotizaciones_almacen" && !(await revisarAutorizacionCotizacion(req, res, await getItem("cotizaciones_almacen", req.params.id)))) return;
  if (req.params.name === "salidas") { // anular una entrega de efectivo: solo dueños, desde "finalizado", y ya no se puede cambiar
    const ya = await getItem("salidas", req.params.id);
    if (ya && ya.estado === "anulado") return res.status(403).json({ error: "Una entrega anulada ya no se puede modificar." });
    if (item && item.estado === "anulado" && (!ya || ya.estado !== "finalizado" || !DUENOS.has(req.user.username))) return res.status(403).json({ error: "No tienes permiso para anular esta entrega." });
  }
  const previo = IGNORAR_BITACORA.has(req.params.name) ? null : await getItem(req.params.name, req.params.id);
  await upsertItem(req.params.name, req.params.id, item);
  await anotarCambio(req, previo ? "editar" : "crear", req.params.name, req.params.id, previo, item);
  res.json(item);
}));

app.delete("/api/collections/:name/:id", requireAuth, checkCollection, checkCollectionRole, asyncRoute(async (req, res) => {
  if (req.user.role === "sucursal") {
    if (SUCURSAL_PERMISOS[req.params.name] !== "rw") return res.status(403).json({ error: "No puedes borrar esto — pídele a tu administrador." });
    const existente = await getItem(req.params.name, req.params.id);
    if (existente && existente.sucursal !== req.user.sucursal) return res.status(403).json({ error: "No tienes permiso para esto" });
  }
  // Borrar un cuadre de auditoría requiere una contraseña adicional, validada
  // aquí en el servidor (nunca en el navegador) contra AI_CLAVE_BORRAR en
  // .env — así no queda visible en el código que se manda al navegador.
  if (req.params.name === "cuadres_auditoria") {
    if (!AI_CLAVE_BORRAR) return res.status(500).json({ error: "El servidor no tiene configurada la contraseña de borrado (AI_CLAVE_BORRAR) — avísale a tu desarrollador." });
    if ((req.body || {}).clave !== AI_CLAVE_BORRAR) return res.status(403).json({ error: "Contraseña incorrecta" });
  }
  const previo = IGNORAR_BITACORA.has(req.params.name) ? null : await getItem(req.params.name, req.params.id);
  await deleteItem(req.params.name, req.params.id);
  await anotarCambio(req, "borrar", req.params.name, req.params.id, previo, null);
  res.status(204).end();
}));

// Borra de un jalón TODO lo que una sucursal capturó (gastos/descuentos/
// ventas por app en Cortes, o conteos en Inventarios) para una fecha
// específica. Igual que borrar un cuadre de auditoría, pide la misma
// contraseña (AI_CLAVE_BORRAR) — nunca se compara en el navegador, solo aquí
// en el servidor. Va antes de la ruta "/:name/:id" a propósito (aunque no
// debería chocar, al tener más segmentos) para dejar clara la prioridad.
const COLECCIONES_BORRABLES_POR_DIA = new Set(["gastos_descuentos_sucursal", "conteos_diarios_inventario"]);
app.delete("/api/collections/:name/dia/:sucursal/:fecha", requireAuth, requireAdmin, checkCollection, asyncRoute(async (req, res) => {
  if (!COLECCIONES_BORRABLES_POR_DIA.has(req.params.name)) {
    return res.status(400).json({ error: "Esta colección no soporta borrado por día" });
  }
  if (!AI_CLAVE_BORRAR) return res.status(500).json({ error: "El servidor no tiene configurada la contraseña de borrado (AI_CLAVE_BORRAR) — avísale a tu desarrollador." });
  if ((req.body || {}).clave !== AI_CLAVE_BORRAR) return res.status(403).json({ error: "Contraseña incorrecta" });
  const items = await listCollection(req.params.name);
  const aBorrar = items.filter((it) => it.sucursal === req.params.sucursal && it.fecha === req.params.fecha);
  await Promise.all(aBorrar.map((it) => deleteItem(req.params.name, it.id)));
  await anotarCambio(req, "borrar", req.params.name, `${req.params.sucursal}/${req.params.fecha}`, null, null, `Eliminó ${aBorrar.length} registro(s) de ${req.params.sucursal} del ${req.params.fecha}`);
  res.json({ borrados: aBorrar.length });
}));

// ---- Listas simples (arreglos de strings/objetos): sucursales y catálogos ----
// La mayoría son solo-admin; unas pocas (ver SUCURSAL_LISTS_RO) también se
// pueden LEER desde sucursal para poblar selects — nunca editar desde ahí.
// Los responsables funcionan en dos capas:
//   • la lista GENERAL ("responsables_sucursal"), que maneja el admin desde
//     Gestión y ven todas las sucursales por igual;
//   • la lista PROPIA de cada sucursal ("responsables_sucursal::<sucursal>"),
//     donde caen los nombres que esa sucursal agrega desde su captura — solo
//     esa sucursal los ve.
// Una sucursal siempre recibe general + propia; el admin sigue viendo y
// editando solo la general.
const nombreListaPropia = (nombre, sucursal) => `${nombre}::${sucursal}`;
async function listaVistaPorSucursal(nombre, sucursal) {
  const general = (await getList(nombre)) ?? [];
  const propia = (await getList(nombreListaPropia(nombre, sucursal))) ?? [];
  return [...new Set([...general, ...propia])];
}

app.get("/api/lists/:name", requireAuth, checkList, checkListRole, asyncRoute(async (req, res) => {
  if (req.user.role === "sucursal" && SUCURSAL_LISTS_AGREGAR.has(req.params.name)) {
    return res.json(await listaVistaPorSucursal(req.params.name, req.user.sucursal));
  }
  const data = await getList(req.params.name);
  // Empleados de asistencia: cada sucursal solo ve a los suyos.
  if (req.user.role === "sucursal" && req.params.name === "empleados_asistencia") {
    return res.json((Array.isArray(data) ? data : []).filter((e) => e && e.sucursal === req.user.sucursal && !e.fechaBaja).map(({ horaEntrada, horaSalida, sueldoSemanal, bonoFijo, ...resto }) => resto)); // ni el horario ni el sueldo de cada quien se muestran a la sucursal
  }
  // Sueldos: solo los ven quien da de alta al personal (rrhh) y los niveles alto y medio.
  if (req.params.name === "empleados_asistencia" && req.user.role === "admin" && !DUENOS.has(req.user.username) && req.user.username !== "jesus_segura" && !SOLO_NOMINAS.has(req.user.username)) {
    return res.json((Array.isArray(data) ? data : []).map((e) => { if (!e) return e; const { sueldoSemanal, bonoFijo, ...resto } = e; return resto; }));
  }
  res.json(data ?? []);
}));

app.put("/api/lists/:name", requireAuth, requireAdmin, checkList, asyncRoute(async (req, res) => {
  if (!Array.isArray(req.body)) return res.status(400).json({ error: "Se esperaba un arreglo" });
  const antes = await getList(req.params.name);
  await setList(req.params.name, req.body);
  try {
    const a = Array.isArray(antes) ? antes : [], b = req.body;
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      const prim = (l) => l.filter((v) => typeof v === "string");
      const nuevos = prim(b).filter((v) => !prim(a).includes(v)), quitados = prim(a).filter((v) => !prim(b).includes(v));
      const partes = [];
      if (nuevos.length) partes.push(`agregó ${nuevos.slice(0, 5).join(", ")}${nuevos.length > 5 ? "…" : ""}`);
      if (quitados.length) partes.push(`quitó ${quitados.slice(0, 5).join(", ")}${quitados.length > 5 ? "…" : ""}`);
      await registrarBitacora({ usuario: req.user.username, rol: req.user.role, accion: "editar", coleccion: `lista:${req.params.name}`, itemId: req.params.name, resumen: `Lista ${req.params.name}: ${partes.join("; ") || `${a.length} → ${b.length} elementos`}` });
    }
  } catch (e) { console.error("Bitácora:", e.message); }
  res.json(req.body);
}));

// Agregar UN valor a una lista, sin poder tocar el resto — a diferencia del
// PUT de arriba (que reemplaza toda la lista y es solo-admin), esta ruta la
// puede usar un usuario "sucursal" para las listas en SUCURSAL_LISTS_AGREGAR
// (por ejemplo, agregar su nombre al catálogo de responsables desde la
// captura, sin necesitar entrar a Gestión).
app.post("/api/lists/:name/agregar", requireAuth, checkList, asyncRoute(async (req, res) => {
  const esAdmin = req.user.role === "admin";
  const puedeAgregar = esAdmin || (req.user.role === "sucursal" && SUCURSAL_LISTS_AGREGAR.has(req.params.name));
  if (!puedeAgregar) return res.status(403).json({ error: "No tienes permiso para esto" });
  const valor = typeof (req.body || {}).valor === "string" ? req.body.valor.trim() : "";
  if (!valor) return res.status(400).json({ error: "Falta el nombre a agregar" });
  if (valor.length > 80) return res.status(400).json({ error: "El nombre es demasiado largo" });
  if (!esAdmin) {
    // Una sucursal agrega a SU lista propia, nunca a la general.
    const visibles = await listaVistaPorSucursal(req.params.name, req.user.sucursal);
    if (!visibles.includes(valor)) {
      const propiaNombre = nombreListaPropia(req.params.name, req.user.sucursal);
      const propia = (await getList(propiaNombre)) ?? [];
      propia.push(valor);
      await setList(propiaNombre, propia);
    }
    return res.json(await listaVistaPorSucursal(req.params.name, req.user.sucursal));
  }
  const actual = (await getList(req.params.name)) ?? [];
  if (!actual.includes(valor)) {
    actual.push(valor);
    await setList(req.params.name, actual);
  }
  res.json(actual);
}));

// ---- Bajas de personal (Nómina sucursales) ----
// Dar de baja NO borra a la persona: le pone fecha y motivo de baja, así su historial
// y los números de rotación se conservan. Una persona dada de baja ya no aparece
// en la captura de asistencia de la sucursal. Lo pueden hacer admin y rrhh.
function requireAdminORrhh(req, res, next) {
  if (req.user?.role !== "admin" && req.user?.role !== "rrhh") return res.status(403).json({ error: "No tienes permiso para esto" });
  next();
}
async function cambiarEmpleado(sucursal, nombre, cambio) {
  const lista = Array.isArray(await getList("empleados_asistencia")) ? await getList("empleados_asistencia") : [];
  const i = lista.findIndex((e) => e && e.sucursal === sucursal && e.nombre === nombre);
  if (i < 0) return null;
  lista[i] = cambio(lista[i]);
  await setList("empleados_asistencia", lista);
  return lista;
}
app.put("/api/nomina/baja", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const { sucursal, nombre, motivo, fecha } = req.body || {};
  if (typeof sucursal !== "string" || typeof nombre !== "string") return res.status(400).json({ error: "Faltan datos" });
  if (!["faltas", "renuncia", "otro"].includes(motivo)) return res.status(400).json({ error: "Motivo inválido" });
  if (typeof fecha !== "string" || !FECHA_RE.test(fecha)) return res.status(400).json({ error: "Fecha inválida" });
  const lista = await cambiarEmpleado(sucursal, nombre, (e) => ({ ...e, fechaBaja: fecha, motivoBaja: motivo }));
  if (!lista) return res.status(404).json({ error: "No se encontró a la persona" });
  await deleteItem("rostros", idRostro(sucursal, nombre)); // los datos de su rostro ya no hacen falta
  res.json(lista);
}));
// Días que trabaja la persona: arreglo de números 0 (domingo) a 6 (sábado). null = no viene; false = inválido.
function diasLaboralesValidos(v) {
  if (v == null) return null;
  if (!Array.isArray(v) || v.length === 0 || v.length > 7 || !v.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) return false;
  return [...new Set(v)].sort((a, b) => a - b);
}
// Alta de personal nuevo (nombre y dos apellidos). Solo admin y rrhh: las sucursales ya no
// agregan nombres; lo que se da de alta aquí aparece en Cortes (responsables) y en Registro asistencia.
app.post("/api/nomina/personal", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const limpio = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
  const tipo = AREAS_PERSONAL[req.body?.tipo] ? req.body.tipo : "sucursal";
  const sucursal = tipo === "sucursal" ? req.body?.sucursal : AREAS_PERSONAL[tipo];
  const nombre = limpio(req.body?.nombre), apPaterno = limpio(req.body?.apellidoPaterno), apMaterno = limpio(req.body?.apellidoMaterno), puesto = limpio(req.body?.puesto);
  if (typeof sucursal !== "string" || !sucursal.trim() || (tipo === "sucursal" && (sucursal === SUCURSAL_FUERA || Object.values(AREAS_PERSONAL).includes(sucursal)))) return res.status(400).json({ error: "Elige la sucursal" });
  const { horaEntrada, horaSalida } = req.body || {};
  const hayHorario = !!horaEntrada || !!horaSalida;
  if (hayHorario && (typeof horaEntrada !== "string" || typeof horaSalida !== "string" || !HORA_RE.test(horaEntrada) || !HORA_RE.test(horaSalida))) return res.status(400).json({ error: "Horario inválido (usa HH:MM)" });
  const dinero = (v) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 10000000 ? Math.round(n * 100) / 100 : NaN; };
  const sueldoSemanal = dinero(req.body?.sueldoSemanal), bonoFijo = dinero(req.body?.bonoFijo);
  if (Number.isNaN(sueldoSemanal) || Number.isNaN(bonoFijo)) return res.status(400).json({ error: "El sueldo y el bono deben ser montos válidos" });
  const diasLab = diasLaboralesValidos(req.body?.diasLaborales);
  if (diasLab === false) return res.status(400).json({ error: "Los días que trabaja son inválidos" });
  if (!nombre || !apPaterno || !apMaterno) return res.status(400).json({ error: "Captura el nombre y los dos apellidos" });
  const completo = `${nombre} ${apPaterno} ${apMaterno}`;
  if (completo.length > 120 || puesto.length > 80) return res.status(400).json({ error: "Texto demasiado largo" });
  const lista = Array.isArray(await getList("empleados_asistencia")) ? await getList("empleados_asistencia") : [];
  if (lista.some((e) => e && e.sucursal === sucursal && !e.fechaBaja && (e.nombre || "").toLowerCase() === completo.toLowerCase())) return res.status(409).json({ error: "Esa persona ya está dada de alta en esa sucursal" });
  lista.push({
    nombre: completo, puesto, sucursal, tipo,
    fechaAlta: typeof req.body?.fechaAlta === "string" && FECHA_RE.test(req.body.fechaAlta) ? req.body.fechaAlta : new Date().toISOString().slice(0, 10),
    ...(hayHorario ? { horaEntrada, horaSalida } : {}),
    ...(sueldoSemanal != null ? { sueldoSemanal } : {}),
    ...(bonoFijo != null ? { bonoFijo } : {}),
    ...(diasLab ? { diasLaborales: diasLab } : {}),
  });
  await setList("empleados_asistencia", lista);
  res.status(201).json(lista);
}));
// Eliminar personal de la lista (su historial de asistencia ya capturado se conserva).
app.delete("/api/nomina/personal", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const { sucursal, nombre } = req.body || {};
  if (typeof sucursal !== "string" || typeof nombre !== "string") return res.status(400).json({ error: "Faltan datos" });
  const lista = Array.isArray(await getList("empleados_asistencia")) ? await getList("empleados_asistencia") : [];
  const nueva = lista.filter((e) => !(e && e.sucursal === sucursal && e.nombre === nombre));
  if (nueva.length === lista.length) return res.status(404).json({ error: "No se encontró a la persona" });
  await setList("empleados_asistencia", nueva);
  await deleteItem("rostros", idRostro(sucursal, nombre));
  res.json(nueva);
}));
// Horario que le toca a cada persona (fijo, todos los días). Lo ponen admin y rrhh en
// Nómina sucursales; la sucursal no lo ve, solo captura la hora real y el sistema compara.
app.put("/api/nomina/horario", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const { sucursal, nombre, entrada, salida } = req.body || {};
  if (typeof sucursal !== "string" || typeof nombre !== "string") return res.status(400).json({ error: "Faltan datos" });
  const vacio = !entrada && !salida;
  if (!vacio && (typeof entrada !== "string" || typeof salida !== "string" || !HORA_RE.test(entrada) || !HORA_RE.test(salida))) return res.status(400).json({ error: "Horario inválido (usa HH:MM)" });
  // Sueldo semanal y bono fijo (opcionales): si vienen vacíos se quitan, si no se guardan.
  const dinero = (v) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 10000000 ? Math.round(n * 100) / 100 : NaN; };
  const cambiaSueldo = Object.prototype.hasOwnProperty.call(req.body, "sueldoSemanal"), cambiaBono = Object.prototype.hasOwnProperty.call(req.body, "bonoFijo");
  const sueldo = cambiaSueldo ? dinero(req.body.sueldoSemanal) : undefined, bono = cambiaBono ? dinero(req.body.bonoFijo) : undefined;
  if (Number.isNaN(sueldo) || Number.isNaN(bono)) return res.status(400).json({ error: "El sueldo y el bono deben ser montos válidos" });
  const diasLab = diasLaboralesValidos(req.body.diasLaborales);
  if (diasLab === false) return res.status(400).json({ error: "Los días que trabaja son inválidos" });
  const lista = await cambiarEmpleado(sucursal, nombre, (e) => {
    const { horaEntrada, horaSalida, ...base } = e;
    let resto = diasLab ? { ...base, diasLaborales: diasLab } : base;
    if (cambiaSueldo) { const { sueldoSemanal, ...r } = resto; resto = sueldo == null ? r : { ...r, sueldoSemanal: sueldo }; }
    if (cambiaBono) { const { bonoFijo, ...r } = resto; resto = bono == null ? r : { ...r, bonoFijo: bono }; }
    return vacio ? resto : { ...resto, horaEntrada: entrada, horaSalida: salida };
  });
  if (!lista) return res.status(404).json({ error: "No se encontró a la persona" });
  res.json(lista);
}));
// Administración (admin/rrhh) clasifica a quien la sucursal dejó sin horas:
// Falta, Descanso o Vacaciones (o lo regresa a Pendiente).
app.put("/api/nomina/estatus-dia", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const { sucursal, fecha, empleado, estatus } = req.body || {};
  if (typeof sucursal !== "string" || typeof empleado !== "string" || typeof fecha !== "string" || !FECHA_RE.test(fecha)) return res.status(400).json({ error: "Faltan datos" });
  if (!["Falta", "Descanso", "Vacaciones", "Pendiente"].includes(estatus)) return res.status(400).json({ error: "Estatus inválido" });
  const id = `asist|${sucursal}|${fecha}`;
  const doc = await getItem("asistencia_sucursal", id);
  if (!doc || !Array.isArray(doc.registros)) return res.status(404).json({ error: "No se encontró ese día" });
  const r = doc.registros.find((x) => x.empleado === empleado);
  if (!r) return res.status(404).json({ error: "No se encontró a la persona en ese día" });
  if (r.entrada || r.salida) return res.status(400).json({ error: "Esa persona tiene horas capturadas; no se puede marcar como falta, descanso o vacaciones" });
  r.estatus = estatus;
  await upsertItem("asistencia_sucursal", id, doc);
  res.json(doc);
}));
// Corregir o eliminar una captura de asistencia de una sucursal (Configuración de cuenta ›
// Registro de asistencia). Solo Recursos Humanos (Cesar y Yessica) y administrador_ricardo.
function requireRrhhODueno(req, res, next) {
  if (req.user?.role === "rrhh" || DUENOS.has(req.user?.username)) return next();
  return res.status(403).json({ error: "No tienes permiso para esto" });
}
app.put("/api/nomina/asistencia", requireAuth, requireRrhhODueno, asyncRoute(async (req, res) => {
  const { sucursal, fecha, registros } = req.body || {};
  if (typeof sucursal !== "string" || typeof fecha !== "string" || !FECHA_RE.test(fecha) || !Array.isArray(registros)) return res.status(400).json({ error: "Faltan datos" });
  const id = `asist|${sucursal}|${fecha}`;
  const doc = await getItem("asistencia_sucursal", id);
  if (!doc || !Array.isArray(doc.registros)) return res.status(404).json({ error: "No se encontró ese día" });
  const nuevos = [];
  for (const orig of doc.registros) {
    const r = registros.find((x) => x && x.empleado === orig.empleado);
    if (!r) { nuevos.push(orig); continue; }
    if (!ESTATUS_ASISTENCIA.has(r.estatus)) return res.status(400).json({ error: `Estatus inválido para ${orig.empleado}` });
    if (r.estatus === "Asistió" || r.estatus === "Retardo") {
      if (!HORA_RE.test(r.entrada || "") || !HORA_RE.test(r.salida || "")) return res.status(400).json({ error: `Falta hora de entrada o salida de ${orig.empleado}` });
      nuevos.push({ ...orig, estatus: r.estatus, entrada: r.entrada, salida: r.salida });
    } else {
      nuevos.push({ ...orig, estatus: r.estatus, entrada: "", salida: "" });
    }
  }
  const actualizado = { ...doc, registros: nuevos, editadoPor: req.user.username };
  await upsertItem("asistencia_sucursal", id, actualizado);
  res.json(actualizado);
}));
app.delete("/api/nomina/asistencia", requireAuth, requireRrhhODueno, asyncRoute(async (req, res) => {
  const { sucursal, fecha } = req.body || {};
  if (typeof sucursal !== "string" || typeof fecha !== "string" || !FECHA_RE.test(fecha)) return res.status(400).json({ error: "Faltan datos" });
  const id = `asist|${sucursal}|${fecha}`;
  if (!(await getItem("asistencia_sucursal", id))) return res.status(404).json({ error: "No se encontró ese día" });
  await deleteItem("asistencia_sucursal", id);
  res.json({ ok: true });
}));
app.put("/api/nomina/reactivar", requireAuth, requireAdminORrhh, asyncRoute(async (req, res) => {
  const { sucursal, nombre } = req.body || {};
  if (typeof sucursal !== "string" || typeof nombre !== "string") return res.status(400).json({ error: "Faltan datos" });
  const lista = await cambiarEmpleado(sucursal, nombre, (e) => { const { fechaBaja, motivoBaja, ...resto } = e; return resto; });
  if (!lista) return res.status(404).json({ error: "No se encontró a la persona" });
  res.json(lista);
}));

// ---- Recordatorios (timbre de notificaciones) — solo usuarios administrativos ----
// Cada recordatorio lo crea una persona (creador) y puede ser: solo para ella
// ("yo"), solo para otra ("otro") o para ambas ("ambos"). A la otra persona
// (destinatario) NO se le impone: le llega como invitación y decide si la
// acepta o la rechaza. Se guardan en la colección "recordatorios", que no está
// en COLLECTIONS a propósito: solo se llega a ella por estas rutas, que
// siempre filtran por la persona que hace la petición.
const COLECCION_RECORDATORIOS = "recordatorios";
const esMio = (r, u) => r.creador === u || r.destinatario === u;
// Reglas de quién puede mandarle un recordatorio a quién:
//   • cualquier cuenta puede crearse recordatorios a sí misma;
//   • las cuentas administrativas también pueden mandarlos a otra cuenta administrativa;
//   • solo "rrhh" (Recursos Humanos) puede además mandarlos a una sucursal;
//   • las sucursales SOLO se pueden poner recordatorios a sí mismas.
const puedeEnviarASucursal = (rol) => rol === "rrhh";

app.get("/api/recordatorios", requireAuth, asyncRoute(async (req, res) => {
  const todos = await listCollection(COLECCION_RECORDATORIOS);
  res.json(todos.filter((r) => esMio(r, req.user.username)));
}));

// Personas a las que se les puede mandar un recordatorio. Las sucursales no
// mandan a nadie; "rrhh" ve además a las sucursales.
app.get("/api/recordatorios/personas", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role === "sucursal") return res.json([]);
  const usuarios = await listUsers();
  res.json(
    usuarios
      .filter((u) => u.username !== req.user.username && (u.role !== "sucursal" || puedeEnviarASucursal(req.user.role)))
      .map((u) => ({ username: u.username, role: u.role, sucursal: u.sucursal || null }))
  );
}));

app.post("/api/recordatorios", requireAuth, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const titulo = typeof b.titulo === "string" ? b.titulo.trim() : "";
  const descripcion = typeof b.descripcion === "string" ? b.descripcion.trim() : "";
  if (!titulo || titulo.length > 120) return res.status(400).json({ error: "Escribe un título (máximo 120 caracteres)" });
  if (descripcion.length > 1000) return res.status(400).json({ error: "La descripción es demasiado larga" });
  if (typeof b.fecha !== "string" || !FECHA_RE.test(b.fecha)) return res.status(400).json({ error: "Elige la fecha del recordatorio" });
  const hora = typeof b.hora === "string" && HORA_RE.test(b.hora) ? b.hora : "";
  if (!["yo", "otro", "ambos"].includes(b.para)) return res.status(400).json({ error: "Elige para quién es" });
  if (req.user.role === "sucursal" && b.para !== "yo") return res.status(403).json({ error: "Solo puedes crear recordatorios para ti" });
  let destinatario = null;
  let destinatarioNombre = null;
  if (b.para !== "yo") {
    const u = typeof b.destinatario === "string" ? await getUserByUsername(b.destinatario) : null;
    const sucursalNoPermitida = u && u.role === "sucursal" && !puedeEnviarASucursal(req.user.role);
    if (!u || sucursalNoPermitida || u.username === req.user.username) return res.status(400).json({ error: "Elige a la otra persona" });
    destinatario = u.username;
    destinatarioNombre = u.role === "sucursal" ? u.sucursal : null;
  }
  const item = {
    id: randomUUID(), titulo, descripcion, fecha: b.fecha, hora,
    creador: req.user.username, para: b.para, destinatario, destinatarioNombre,
    // Respuesta de la otra persona; "pendiente" hasta que acepte o rechace.
    respuesta: destinatario ? "pendiente" : null,
    hechoCreador: false, hechoDestinatario: false,
    creadoEn: new Date().toISOString(),
  };
  await upsertItem(COLECCION_RECORDATORIOS, item.id, item);
  res.status(201).json(item);
}));

// La otra persona acepta o rechaza.
app.put("/api/recordatorios/:id/responder", requireAuth, asyncRoute(async (req, res) => {
  const r = await getItem(COLECCION_RECORDATORIOS, req.params.id);
  if (!r || r.destinatario !== req.user.username) return res.status(404).json({ error: "No se encontró el recordatorio" });
  const accion = (req.body || {}).accion;
  if (accion !== "aceptar" && accion !== "rechazar") return res.status(400).json({ error: "Acción inválida" });
  r.respuesta = accion === "aceptar" ? "aceptado" : "rechazado";
  await upsertItem(COLECCION_RECORDATORIOS, r.id, r);
  res.json(r);
}));

// Marcar como hecho (o deshacer) — cada quien marca el suyo.
app.put("/api/recordatorios/:id/hecho", requireAuth, asyncRoute(async (req, res) => {
  const r = await getItem(COLECCION_RECORDATORIOS, req.params.id);
  if (!r || !esMio(r, req.user.username)) return res.status(404).json({ error: "No se encontró el recordatorio" });
  const hecho = !!(req.body || {}).hecho;
  if (r.creador === req.user.username) r.hechoCreador = hecho;
  else r.hechoDestinatario = hecho;
  await upsertItem(COLECCION_RECORDATORIOS, r.id, r);
  res.json(r);
}));

// Borra: quien lo creó lo borra para todos; la otra persona solo lo quita de su lista.
app.delete("/api/recordatorios/:id", requireAuth, asyncRoute(async (req, res) => {
  const r = await getItem(COLECCION_RECORDATORIOS, req.params.id);
  if (!r || !esMio(r, req.user.username)) return res.status(404).json({ error: "No se encontró el recordatorio" });
  if (r.creador === req.user.username) await deleteItem(COLECCION_RECORDATORIOS, r.id);
  else { r.respuesta = "rechazado"; await upsertItem(COLECCION_RECORDATORIOS, r.id, r); }
  res.status(204).end();
}));

// ---- Pendientes: notas personales en hilos (solo cuentas de oficina; cada quien ve solo las suyas) ----
// Un hilo = un título + mensajes con fecha. Cualquier mensaje puede convertirse en recordatorio
// diario (todos los días o solo algunos días de la semana). Colección fuera de COLLECTIONS: solo se
// llega por estas rutas, que siempre filtran por quien hace la petición.
const COLECCION_NOTAS = "notas_hilos";
function soloOficina(req, res, next) {
  if (req.user?.role === "sucursal") return res.status(403).json({ error: "No tienes permiso para esto" });
  next();
}
function limpiarRecordatorio(r) {
  if (!r || typeof r !== "object") return null;
  const dias = Array.isArray(r.dias) ? [...new Set(r.dias.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const hora = typeof r.hora === "string" && HORA_RE.test(r.hora) ? r.hora : "";
  return { dias: dias.length === 7 ? [] : dias, hora }; // [] = todos los días
}
// Los comentarios pueden tener respuestas (un hilo dentro del comentario), y estas a su vez otras: se guardan
// en "respuestas" de cada comentario. Estas funciones buscan un comentario a cualquier profundidad.
const MAX_NIVEL_RESPUESTAS = 6;
function buscarMensaje(lista, id, nivel = 0) {
  for (const m of lista) {
    if (m.id === id) return { m, lista, nivel };
    const r = buscarMensaje(m.respuestas || [], id, nivel + 1);
    if (r) return r;
  }
  return null;
}
const contarMensajes = (lista) => lista.reduce((n, m) => n + 1 + contarMensajes(m.respuestas || []), 0);
async function hiloPropio(req, res) {
  const h = await getItem(COLECCION_NOTAS, req.params.id);
  if (!h || h.owner !== req.user.username) { res.status(404).json({ error: "No se encontró el pendiente" }); return null; }
  return h;
}
// Cada quien ve sus pendientes (owner) y los que él mandó a otra persona (creador): de esos solo lee las
// actualizaciones. Lo que otra persona escribe en su propio perfil nunca se comparte.
app.get("/api/notas", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const todos = await listCollection(COLECCION_NOTAS);
  res.json(todos.filter((h) => h.owner === req.user.username || h.creador === req.user.username));
}));
app.get("/api/notas/personas", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  if (SOLO_NOMINAS.has(req.user.username)) return res.json([]);
  const usuarios = await listUsers();
  res.json(usuarios.filter((u) => u.username !== req.user.username && u.role !== "sucursal").map((u) => ({ username: u.username, role: u.role })));
}));
app.post("/api/notas", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const texto = typeof b.texto === "string" ? b.texto.trim() : "";
  const titulo = typeof b.titulo === "string" ? b.titulo.trim().slice(0, 120) : "";
  if (!texto || texto.length > 2000) return res.status(400).json({ error: "Escribe el pendiente (máximo 2000 caracteres)" });
  let owner = req.user.username, creador;
  if (typeof b.para === "string" && b.para && b.para !== req.user.username) {
    if (SOLO_NOMINAS.has(req.user.username)) return res.status(403).json({ error: "Solo puedes crear pendientes para ti" });
    const u = await getUserByUsername(b.para);
    if (!u || u.role === "sucursal") return res.status(400).json({ error: "Elige a la persona" });
    owner = u.username; creador = req.user.username;
  }
  const ahora = new Date().toISOString();
  const rec = b.recordatorio ? limpiarRecordatorio(b.recordatorio) : null;
  const m = { id: randomUUID(), texto, fecha: ahora, recordatorio: rec, autor: req.user.username };
  const h = { id: randomUUID(), owner, ...(creador ? { creador } : {}), titulo, mensajes: [m], recordatorio: rec ? { ...rec, texto, mensajeId: m.id, desde: ahora } : null, hechoFechas: [], creadoEn: ahora, actualizadoEn: ahora };
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.status(201).json(h);
}));
app.post("/api/notas/:id/mensajes", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const b = req.body || {};
  const texto = typeof b.texto === "string" ? b.texto.trim() : "";
  if (!texto || texto.length > 2000) return res.status(400).json({ error: "Escribe el comentario (máximo 2000 caracteres)" });
  if (h.mensajes.length >= 500) return res.status(400).json({ error: "Este hilo ya es muy largo" });
  if (h.cerrado) return res.status(400).json({ error: "Este pendiente ya terminó. Reábrelo si quieres seguir agregándole comentarios." });
  const ahora = new Date().toISOString();
  const rec = b.recordatorio ? limpiarRecordatorio(b.recordatorio) : null;
  const m = { id: randomUUID(), texto, fecha: ahora, recordatorio: rec, autor: req.user.username };
  if (rec) {
    // Un comentario marcado como recordatorio diario NO se queda en el hilo: el hilo original termina (queda
    // registrado, cerrado) y el comentario pasa a vivir en Procesos como tarea diaria (con los mismos días y hora).
    const proceso = {
      id: randomUUID(), titulo: texto.length > 160 ? `${texto.slice(0, 157)}…` : texto, descripcion: texto.length > 160 ? texto.slice(0, 1000) : "",
      dias: limpiarDias(rec.dias), hora: rec.hora || "", owner: req.user.username, creador: req.user.username, hechoFechas: [], creadoEn: ahora, origenPendienteId: h.id,
    };
    h.cerrado = true; h.cerradoEn = ahora; h.cerradoPor = req.user.username; h.procesoId = proceso.id;
    h.recordatorio = null; h.hechoFechas = []; h.actualizadoEn = ahora;
    await upsertItem(COLECCION_PROCESOS, proceso.id, proceso);
    await upsertItem(COLECCION_NOTAS, h.id, h);
    return res.status(201).json({ derivado: true, hilo: h, proceso });
  }
  h.mensajes.push(m);
  h.actualizadoEn = ahora;
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.status(201).json(h);
}));
app.put("/api/notas/:id", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const b = req.body || {};
  if (typeof b.titulo === "string") h.titulo = b.titulo.trim().slice(0, 120);
  if (b.quitarRecordatorio) h.recordatorio = null;
  if (b.reabrir) { h.cerrado = false; h.cerradoEn = null; h.cerradoPor = null; }
  if (typeof b.miDia === "boolean") h.miDia = b.miDia; // "Mi día": los pendientes en los que me concentro hoy
  const soloMiDia = typeof b.miDia === "boolean" && Object.keys(b).length === 1;
  if (!soloMiDia) h.actualizadoEn = new Date().toISOString();
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.json(h);
}));
// Marcar un comentario como hecho (o deshacer): cada comentario se marca por separado.
app.put("/api/notas/:id/mensajes/:mid", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const enc = buscarMensaje(h.mensajes, req.params.mid);
  if (!enc) return res.status(404).json({ error: "No se encontró el comentario" });
  const m = enc.m;
  m.hecho = !!(req.body || {}).hecho;
  m.hechoEn = m.hecho ? new Date().toISOString() : null;
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.json(h);
}));
// Eliminar UN comentario del hilo (el resto del pendiente se queda). El último comentario no se puede
// quitar: para eso se elimina el pendiente completo. Si el comentario era el recordatorio activo, el
// recordatorio se quita con él.
app.delete("/api/notas/:id/mensajes/:mid", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const enc = buscarMensaje(h.mensajes, req.params.mid);
  if (!enc) return res.status(404).json({ error: "No se encontró el comentario" });
  const esRaiz = enc.lista === h.mensajes;
  if (esRaiz && h.mensajes.length <= 1) return res.status(400).json({ error: "Es el único comentario: para quitarlo elimina el pendiente completo." });
  enc.lista.splice(enc.lista.indexOf(enc.m), 1); // se va con todas sus respuestas
  if (esRaiz && h.recordatorio && h.recordatorio.mensajeId === req.params.mid) { h.recordatorio = null; h.hechoFechas = []; }
  h.actualizadoEn = new Date().toISOString();
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.json(h);
}));
// Responder a un comentario (o a una respuesta): crea un hilo dentro de ese comentario.
app.post("/api/notas/:id/mensajes/:mid/respuestas", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const texto = typeof req.body?.texto === "string" ? req.body.texto.trim() : "";
  if (!texto || texto.length > 2000) return res.status(400).json({ error: "Escribe la respuesta (máximo 2000 caracteres)" });
  if (h.cerrado) return res.status(400).json({ error: "Este pendiente ya terminó. Reábrelo si quieres seguir agregándole comentarios." });
  const enc = buscarMensaje(h.mensajes, req.params.mid);
  if (!enc) return res.status(404).json({ error: "No se encontró el comentario" });
  if (enc.nivel >= MAX_NIVEL_RESPUESTAS) return res.status(400).json({ error: "Este hilo ya tiene demasiados niveles." });
  if (contarMensajes(h.mensajes) >= 500) return res.status(400).json({ error: "Este hilo ya es muy largo" });
  const ahora = new Date().toISOString();
  enc.m.respuestas = [...(enc.m.respuestas || []), { id: randomUUID(), texto, fecha: ahora, autor: req.user.username, respuestas: [] }];
  h.actualizadoEn = ahora;
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.status(201).json(h);
}));
app.put("/api/notas/:id/hecho-hoy", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await hiloPropio(req, res); if (!h) return;
  const { fecha, hecho } = req.body || {};
  if (typeof fecha !== "string" || !FECHA_RE.test(fecha)) return res.status(400).json({ error: "Fecha inválida" });
  const set = new Set(h.hechoFechas || []);
  if (hecho) set.add(fecha); else set.delete(fecha);
  h.hechoFechas = [...set].sort().slice(-60);
  await upsertItem(COLECCION_NOTAS, h.id, h);
  res.json(h);
}));
// Lo borra su dueño o, si es un pendiente que él mandó, quien lo asignó.
app.delete("/api/notas/:id", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const h = await getItem(COLECCION_NOTAS, req.params.id);
  if (!h || (h.owner !== req.user.username && h.creador !== req.user.username)) return res.status(404).json({ error: "No se encontró el pendiente" });
  await deleteItem(COLECCION_NOTAS, h.id);
  res.status(204).end();
}));

// ---- Procesos: lo que cada persona de oficina hace a diario o cada semana ----
// Un proceso tiene título, descripción, los días de la semana en que toca (vacío = todos los días) y una
// hora opcional. Lo puede crear la propia persona o asignárselo otra cuenta de oficina. El responsable
// (owner) marca cada día como hecho; quien lo creó (creador) lo edita, lo borra y ve su cumplimiento.
// Colección fuera de COLLECTIONS: solo se llega por estas rutas, que siempre filtran por quien pide.
const COLECCION_PROCESOS = "procesos_tareas";
const SOLO_PROPIOS_PROCESOS = (u) => SOLO_NOMINAS.has(u); // las cuentas de nivel bajo solo tienen procesos propios
const limpiarDias = (d) => { const dias = Array.isArray(d) ? [...new Set(d.map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort() : []; return dias.length === 7 ? [] : dias; };
app.get("/api/procesos", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const todos = await listCollection(COLECCION_PROCESOS);
  res.json(todos.filter((p) => p.owner === req.user.username || p.creador === req.user.username));
}));
app.get("/api/procesos/personas", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  if (SOLO_PROPIOS_PROCESOS(req.user.username)) return res.json([]);
  const usuarios = await listUsers();
  res.json(usuarios.filter((u) => u.username !== req.user.username && u.role !== "sucursal").map((u) => ({ username: u.username, role: u.role })));
}));
app.post("/api/procesos", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const titulo = typeof b.titulo === "string" ? b.titulo.trim() : "";
  const descripcion = typeof b.descripcion === "string" ? b.descripcion.trim() : "";
  if (!titulo || titulo.length > 160) return res.status(400).json({ error: "Escribe el proceso (máximo 160 caracteres)" });
  if (descripcion.length > 1000) return res.status(400).json({ error: "La descripción es demasiado larga" });
  const hora = typeof b.hora === "string" && HORA_RE.test(b.hora) ? b.hora : "";
  let owner = req.user.username;
  if (typeof b.para === "string" && b.para && b.para !== req.user.username) {
    if (SOLO_PROPIOS_PROCESOS(req.user.username)) return res.status(403).json({ error: "Solo puedes crear procesos para ti" });
    const u = await getUserByUsername(b.para);
    if (!u || u.role === "sucursal") return res.status(400).json({ error: "Elige a la persona" });
    owner = u.username;
  }
  const item = { id: randomUUID(), titulo, descripcion, dias: limpiarDias(b.dias), hora, owner, creador: req.user.username, hechoFechas: [], creadoEn: new Date().toISOString() };
  await upsertItem(COLECCION_PROCESOS, item.id, item);
  res.status(201).json(item);
}));
app.put("/api/procesos/:id", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const p = await getItem(COLECCION_PROCESOS, req.params.id);
  if (!p || p.creador !== req.user.username) return res.status(404).json({ error: "No se encontró el proceso" });
  const b = req.body || {};
  if (typeof b.titulo === "string") { const t = b.titulo.trim(); if (!t || t.length > 160) return res.status(400).json({ error: "Escribe el proceso (máximo 160 caracteres)" }); p.titulo = t; }
  if (typeof b.descripcion === "string") { const d = b.descripcion.trim(); if (d.length > 1000) return res.status(400).json({ error: "La descripción es demasiado larga" }); p.descripcion = d; }
  if (b.dias !== undefined) p.dias = limpiarDias(b.dias);
  if (typeof b.hora === "string") p.hora = HORA_RE.test(b.hora) ? b.hora : "";
  await upsertItem(COLECCION_PROCESOS, p.id, p);
  res.json(p);
}));
// El responsable marca (o deshace) un día como hecho.
app.put("/api/procesos/:id/hecho", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const p = await getItem(COLECCION_PROCESOS, req.params.id);
  if (!p || p.owner !== req.user.username) return res.status(404).json({ error: "No se encontró el proceso" });
  const { fecha, hecho } = req.body || {};
  if (typeof fecha !== "string" || !FECHA_RE.test(fecha)) return res.status(400).json({ error: "Fecha inválida" });
  const set = new Set(p.hechoFechas || []);
  if (hecho) set.add(fecha); else set.delete(fecha);
  p.hechoFechas = [...set].sort().slice(-120);
  await upsertItem(COLECCION_PROCESOS, p.id, p);
  res.json(p);
}));
app.delete("/api/procesos/:id", requireAuth, soloOficina, asyncRoute(async (req, res) => {
  const p = await getItem(COLECCION_PROCESOS, req.params.id);
  if (!p || p.creador !== req.user.username) return res.status(404).json({ error: "No se encontró el proceso" });
  await deleteItem(COLECCION_PROCESOS, p.id);
  res.status(204).end();
}));

// ---- Ventas sucursal automáticas desde Odoo (opcional, solo admin) ----
// Si la sucursal todavía no está conectada, o el servidor no tiene la
// configuración de Odoo puesta, regresa un error claro — el frontend, en ese
// caso, deja seguir usando la subida de archivo a mano sin problema.
app.get("/api/odoo/ventas-sucursal", requireAuth, requireAdminOInventarios, asyncRoute(async (req, res) => {
  const { sucursal, desde, hasta } = req.query;
  if (!sucursal || !desde || !hasta) return res.status(400).json({ error: "Falta sucursal, desde o hasta" });
  if (!process.env.ODOO_URL) return res.status(503).json({ error: "La conexión con Odoo no está configurada en este servidor." });
  const configId = ODOO_SUCURSAL_A_CONFIG[sucursal];
  if (configId == null) return res.status(404).json({ error: `"${sucursal}" todavía no está conectada con Odoo — sube el archivo a mano.` });

  const uid = await odooLogin();
  // Odoo guarda "date" en UTC, pero las sucursales operan en hora de Nuevo
  // León (UTC-6) — agrupar por día directamente en Odoo (date:day) mezclaría
  // mal los días cerca de la medianoche. En vez de eso, pedimos un día de
  // margen de cada lado y calculamos aquí, orden por orden, a qué día local
  // pertenece cada una antes de sumarla (ver fechaLocalMx en odoo.js).
  const margenDesde = sumarDiasISO(desde, -1);
  const margenHasta = sumarDiasISO(hasta, 1);
  const ordenes = await odooExecuteKw(
    uid,
    "report.pos.order",
    "search_read",
    [[["config_id", "=", configId], ["date", ">=", `${margenDesde} 00:00:00`], ["date", "<=", `${margenHasta} 23:59:59`]]],
    { fields: ["date", "price_total"] }
  );
  const out = {};
  ordenes.forEach((o) => {
    const iso = fechaLocalMx(o.date);
    if (iso >= desde && iso <= hasta) out[iso] = Math.round(((out[iso] || 0) + (o.price_total || 0)) * 100) / 100;
  });
  res.json(out);
}));

// ---- Consumo por ventas (inventario), automático desde Odoo, por producto/día ----
// Regresa, para el rango pedido, cuánto se vendió de cada producto cada día en
// esa sucursal — { "2026-09-03": { "Nieve Yogurt Chica": 12, ... }, ... }. El
// nombre del producto viene tal cual está en Odoo (sin el código "[001]" al
// frente); el lado de Inventarios hace el emparejamiento contra los productos
// que cada sucursal decidió llevar (no hay catálogo fijo).
app.get("/api/odoo/consumo-ventas", requireAuth, requireAdminOInventarios, asyncRoute(async (req, res) => {
  const { sucursal, desde, hasta } = req.query;
  if (!sucursal || !desde || !hasta) return res.status(400).json({ error: "Falta sucursal, desde o hasta" });
  if (!process.env.ODOO_URL) return res.status(503).json({ error: "La conexión con Odoo no está configurada en este servidor." });
  const configId = ODOO_SUCURSAL_A_CONFIG[sucursal];
  if (configId == null) return res.status(404).json({ error: `"${sucursal}" todavía no está conectada con Odoo.` });

  const uid = await odooLogin();
  // Mismo truco que en /ventas-sucursal: pedimos un día de margen de cada lado
  // y calculamos el día local orden por orden, en vez de confiar en el
  // agrupado "date:day" de Odoo (que usa UTC y desfasaría ventas cerca de la
  // medianoche).
  const margenDesde = sumarDiasISO(desde, -1);
  const margenHasta = sumarDiasISO(hasta, 1);
  const lineas = await odooExecuteKw(
    uid,
    "report.pos.order",
    "search_read",
    [[["config_id", "=", configId], ["date", ">=", `${margenDesde} 00:00:00`], ["date", "<=", `${margenHasta} 23:59:59`]]],
    { fields: ["date", "product_id", "product_qty"] }
  );
  const out = {};
  lineas.forEach((l) => {
    const iso = fechaLocalMx(l.date);
    if (iso < desde || iso > hasta) return;
    if (!l.product_id) return;
    // El nombre en Odoo trae un código al frente, ej. "[001]Nieve Yogurt
    // Chica" — se lo quitamos para que sea más fácil de emparejar a simple
    // vista con lo que captura cada sucursal.
    const nombre = String(l.product_id[1] || "").replace(/^\[[^\]]*\]\s*/, "").trim();
    if (!nombre) return;
    if (!out[iso]) out[iso] = {};
    out[iso][nombre] = Math.round(((out[iso][nombre] || 0) + (l.product_qty || 0)) * 100) / 100;
  });
  res.json(out);
}));

// ---- Checador en el celular (passkey + red de la sucursal + ubicación). Ver checador.js ----
const checador = montarChecador(app, { requireAuth, getItem, upsertItem, deleteItem, listCollection, getList, asyncRoute, DUENOS });
// ---- Checador por rostro (o PIN), equipos y Registro de asistencia. Ver checador-rostro.js ----
montarChecadorRostro(app, { requireAuth, getItem, upsertItem, deleteItem, listCollection, getList, asyncRoute, DUENOS, ...checador });
montarVentasSucursales(app, { requireAuth, getItem, upsertItem, listCollection, asyncRoute, usuariosPermitidos: new Set([...DUENOS, "jesus_segura"]) });

app.get("/api/health", (req, res) => res.json({ ok: true }));

// ---- Sirve el frontend ya compilado (producción) si existe ----
const distPath = path.join(__dirname, "..", "frontend", "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("*", (req, res) => {
    if (req.path.startsWith("/api/")) return res.status(404).end();
    res.sendFile(path.join(distPath, "index.html"));
  });
}

// Migración única: "Productos de Inventario" pasó de ser un catálogo por
// sucursal a uno solo, compartido por todas (ver COLECCIONES_GLOBALES
// arriba) — se decidió que el catálogo de Las Puentes es el que queda para
// todas. Esto borra lo que hubiera quedado de cualquier otra sucursal; es
// idempotente (si ya no hay nada que no sea de Las Puentes, no hace nada),
// así que es seguro dejarla aquí para cuando el servidor arranque.
async function migrarProductosInventarioAGlobal() {
  const items = await listCollection("productos_inventario");
  const sobrantes = items.filter((it) => it.sucursal && it.sucursal !== "Las Puentes");
  if (sobrantes.length === 0) return;
  await Promise.all(sobrantes.map((it) => deleteItem("productos_inventario", it.id)));
  console.log(`Productos de Inventario: catálogo unificado — se quitaron ${sobrantes.length} producto(s) que eran de otras sucursales (se quedó el de Las Puentes).`);
}

// La pantalla de "Conciliación semanal" pasó por dos rediseños antes de
// llegar a su versión final (una vista de solo lectura, sin nada que
// capturar ahí — todo sale automático de conteos_diarios_inventario y
// Odoo). Esto borra cualquier registro que haya quedado de las dos
// versiones descartadas: la primera (estatus/aclaración por semana) y la
// segunda (captura diaria manual). Ambas colecciones ya ni siquiera están
// en COLLECTIONS, pero listCollection/deleteItem trabajan directo contra
// Postgres por nombre, así que igual pueden limpiarse aquí.
async function borrarConciliacionSemanalVieja() {
  for (const nombre of ["conciliaciones_semanales_inventario", "conciliaciones_diarias_inventario"]) {
    const items = await listCollection(nombre);
    if (items.length === 0) continue;
    await Promise.all(items.map((it) => deleteItem(nombre, it.id)));
    console.log(`Conciliación semanal: se borraron ${items.length} registro(s) de "${nombre}" (diseño ya descartado).`);
  }
}

// Migración única: hasta ahora los responsables eran UNA lista que compartían
// todas las sucursales. Lo que había ahí lo fueron agregando desde captura
// (solo se usaba Las Puentes), así que se pasa a la lista propia de Las
// Puentes y la general queda vacía para que el admin la use solo con lo que
// quiera que vean todas. Se anota que ya se hizo para no repetirla.
async function separarResponsablesPorSucursal() {
  const marca = (await getList("migraciones_hechas")) ?? [];
  if (marca.includes("responsables_por_sucursal")) return;
  const general = (await getList("responsables_sucursal")) ?? [];
  if (general.length) {
    const propiaNombre = nombreListaPropia("responsables_sucursal", "Las Puentes");
    const propia = (await getList(propiaNombre)) ?? [];
    await setList(propiaNombre, [...new Set([...propia, ...general])]);
    await setList("responsables_sucursal", []);
    console.log(`Responsables: ${general.length} nombre(s) pasaron de la lista compartida a la propia de Las Puentes.`);
  }
  await setList("migraciones_hechas", [...marca, "responsables_por_sucursal"]);
}

// Deja UNA sola vez un recordatorio para el dueño sobre los respaldos
// automáticos (queda anotada una marca para que, si lo borra, no reaparezca).
async function sembrarRecordatorioRespaldos() {
  const marca = "recordatorio_respaldos_sembrado";
  const marcas = (await getList("marcas_sistema")) ?? [];
  if (marcas.includes(marca)) return;
  const f = new Date(); f.setDate(f.getDate() + 3);
  const fecha = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
  await upsertItem(COLECCION_RECORDATORIOS, "sistema-respaldos", {
    id: "sistema-respaldos",
    titulo: "Programar respaldos automáticos de la base de datos",
    descripcion: "Antes de que las sucursales capturen en serio: dejar respaldos automáticos (Neon de pago con historial más largo, o el respaldo programado en tu Mac con `npm run respaldo`) y probar una restauración con `npm run restaurar` en modo simulacro.",
    fecha, hora: "", creador: SUPERADMIN, para: "yo", destinatario: null, respuesta: null,
    hechoCreador: false, hechoDestinatario: false, creadoEn: new Date().toISOString(),
  });
  await setList("marcas_sistema", [...marcas, marca]);
}

initDb()
  .then(() => reconstruirBitacoraInicial().then((n) => n && console.log(`Bitácora: ${n} registros reconstruidos (últimos 30 días)`)).catch((e) => console.error("Bitácora:", e.message)))
  .then(() => separarResponsablesPorSucursal())
  .then(() => sembrarRecordatorioRespaldos())
  .then(() => migrarProductosInventarioAGlobal())
  .then(() => borrarConciliacionSemanalVieja())
  .then(() => {
    // Host explícito 0.0.0.0: Render escanea el puerto por IPv4 y no lo
    // detectaba con el bind por defecto (":::"), así que el deploy expiraba.
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Frutal Yogurt backend escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("No se pudo conectar a la base de datos:", err.message);
    process.exit(1);
  });
