import crypto from "crypto";
import { ahoraMx, ipClave, ipCliente, distanciaM } from "./checador.js";

// ---------------------------------------------------------------------------------------------
// CHECADOR POR ROSTRO
//   • EQUIPO compartido (celular o tableta fija de un lugar): se vincula una vez con un código y desde
//     entonces entra con su propia llave (no con una cuenta). Esa llave solo sirve para checar; un dueño la
//     cancela desde Control financiero › Registro de asistencia › Equipos.
//   • El navegador convierte el rostro en 128 números y solo eso llega aquí: no se envía ni se guarda ninguna
//     foto. Se guardan CIFRADOS (AES-256-GCM), nunca regresan al navegador y se borran al causar baja.
//   • La hora la pone el servidor. La 1.ª checada del día es la entrada y la siguiente, la salida.
//   • El equipo del lugar "Prueba" reconoce a todo el personal, no exige red ni ubicación y guarda aparte, para
//     ensayar sin tocar la asistencia real.
// Colecciones internas (fuera de COLLECTIONS, solo se llega por estas rutas): rostros, checador_equipos y
// checadas (compartida con checador.js: es la que llena el Registro de asistencia de las sucursales).
// ---------------------------------------------------------------------------------------------

export const LUGAR_PRUEBA = "Prueba";
export const DIM = 128;
// Distancia entre dos rostros: 0 = idénticos. La biblioteca sugiere 0.6; aquí se es más estricto.
export const UMBRAL = 0.5;
export const MARGEN = 0.05;          // el 2.º más parecido debe quedar al menos así de lejos del 1.º
const UMBRAL_DUPLICADO = 0.42;       // al registrar: si se parece así a otra persona, se rechaza
const UMBRAL_CONOCIDO = 0.55;        // primera revisión, un poco más amplia: la decisión final usa UMBRAL
const MUESTRAS = 3;
const MINUTOS_REPETIDA = 30;         // checar otra vez dentro de este rato no cuenta como salida
const HORAS_AUTORIZACION = 24;
const MAX_INTENTOS_PIN = 5, BLOQUEO_PIN_MS = 15 * 60 * 1000;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/, HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

let claveCache = null;
function claveCifrado() {
  if (claveCache) return claveCache;
  const base = process.env.ROSTRO_CLAVE || process.env.JWT_SECRET;
  if (!base) throw new Error("Falta ROSTRO_CLAVE o JWT_SECRET");
  claveCache = crypto.scryptSync(base, "frutal-yogurt-rostros", 32);
  return claveCache;
}
export function cifrar(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", claveCifrado(), iv);
  const d = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return `${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${d.toString("base64")}`;
}
export function descifrar(txt) {
  const [iv, tag, d] = String(txt).split(".").map((x) => Buffer.from(x, "base64"));
  const c = crypto.createDecipheriv("aes-256-gcm", claveCifrado(), iv);
  c.setAuthTag(tag);
  return JSON.parse(Buffer.concat([c.update(d), c.final()]).toString("utf8"));
}

export const esDescriptor = (d) => Array.isArray(d) && d.length === DIM && d.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 2) && d.some((x) => x !== 0);
export const distancia = (a, b) => { let s = 0; for (let i = 0; i < DIM; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
const redondear = (d) => d.map((x) => Math.round(x * 1e5) / 1e5);

// Busca de quién es el rostro. `muestras` son tomas de la MISMA persona (antes y después de girar la cara):
// todas deben parecerse entre sí y todas deben señalar a la misma persona.
export function buscarRostro(muestras, personas) {
  for (let i = 1; i < muestras.length; i++) if (distancia(muestras[0], muestras[i]) > UMBRAL) return { error: "La cara cambió durante la toma. Inténtalo de nuevo." };
  const orden = personas
    .map((p) => ({ persona: p, d: Math.max(...muestras.map((m) => Math.min(...p.descriptores.map((x) => distancia(m, x))))) }))
    .sort((a, b) => a.d - b.d);
  const [uno, dos] = orden;
  if (!uno || uno.d > UMBRAL) return { error: "No te reconocemos. Acércate, busca buena luz e inténtalo de nuevo.", distancia: uno?.d ?? null };
  if (dos && dos.d - uno.d < MARGEN) return { error: "No quedó claro quién eres. Inténtalo de nuevo o usa tu PIN.", distancia: uno.d };
  return { persona: uno.persona, distancia: uno.d };
}

const aMin = (h) => { const [a, b] = h.split(":").map(Number); return a * 60 + b; };
// Qué significa una checada a esta hora, según lo que ya hay ese día.
export function decidirChecada(doc, hora) {
  if (!doc?.entrada) return "entrada";
  const ultima = doc.salida || doc.entrada;
  let min = aMin(hora) - aMin(ultima);
  if (min < 0) min += 1440;
  return min < MINUTOS_REPETIDA ? "repetida" : "salida";
}

const hashPin = (pin, sal) => crypto.scryptSync(String(pin), sal, 32).toString("hex");
const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const iguales = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Sin 0/O ni 1/I/L, para que se dicte y se escriba sin errores.
const LETRAS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const nuevoCodigo = () => Array.from({ length: 8 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join("");
const limpiarCodigo = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const idRostro = (sucursal, nombre) => `rostro|${sucursal}|${nombre}`;

export function montarChecadorRostro(app, { requireAuth, getItem, upsertItem, deleteItem, listCollection, getList, asyncRoute, DUENOS, esGestor, configDe, redesAprobadas }) {
  const texto = (v, max = 120) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
  const error = (res, status, e) => { res.status(status).json({ error: e }); return null; };
  const gestor = (req, res, next) => (esGestor(req.user) ? next() : error(res, 403, "No tienes permiso para esto"));
  const dueno = (req, res, next) => (DUENOS.has(req.user?.username) ? next() : error(res, 403, "Solo los dueños pueden hacer esto"));

  const intentos = new Map();
  function limitar(res, llave, max = 60, ventana = 5 * 60 * 1000) {
    const t = Date.now(), r = intentos.get(llave);
    if (intentos.size > 5000) for (const [k, v] of intentos) if (t - v.t > ventana) intentos.delete(k);
    if (!r || t - r.t > ventana) { intentos.set(llave, { n: 1, t }); return true; }
    r.n += 1;
    if (r.n > max) { error(res, 429, "Demasiados intentos. Espera unos minutos."); return false; }
    return true;
  }

  // ---------------- Personal y rostros ----------------
  const empleados = async () => { const l = await getList("empleados_asistencia"); return Array.isArray(l) ? l.filter((e) => e && e.nombre && e.sucursal) : []; };
  // Personal activo de un lugar; en "Prueba", el de todos los lugares.
  const activosDe = async (lugar) => (await empleados()).filter((e) => !e.fechaBaja && (lugar === LUGAR_PRUEBA || e.sucursal === lugar));
  const abrir = (r) => { if (!r?.datos) return null; try { return descifrar(r.datos); } catch { return null; } };
  async function conRostro(lugar) {
    const activos = new Set((await activosDe(lugar)).map((e) => idRostro(e.sucursal, e.nombre)));
    return (await listCollection("rostros")).filter((r) => activos.has(r.id)).map((r) => ({ empleado: r.empleado, sucursal: r.sucursal, descriptores: abrir(r) })).filter((r) => r.descriptores);
  }
  const autorizado = (r) => !!r?.autorizado && r.autorizado.hasta > new Date().toISOString();
  // Quien ya causó baja deja de tener sus datos guardados.
  async function depurarBajas() {
    const emps = await empleados();
    for (const r of await listCollection("rostros")) {
      const suyos = emps.filter((e) => e.sucursal === r.sucursal && e.nombre === r.empleado);
      if (suyos.length && suyos.every((e) => e.fechaBaja)) await deleteItem("rostros", r.id);
    }
  }
  // Que las tres tomas sean buenas y que esa cara no esté ya registrada con otro nombre.
  async function revisarTomas(res, d, id = null) {
    if (!Array.isArray(d) || d.length !== MUESTRAS || !d.every(esDescriptor)) return error(res, 400, "La toma no salió bien. Inténtalo de nuevo.");
    for (let i = 1; i < d.length; i++) if (distancia(d[0], d[i]) > UMBRAL_DUPLICADO) return error(res, 400, "Las tomas no coinciden entre sí. Repite el registro sin moverte y con buena luz.");
    const otro = (await conRostro(LUGAR_PRUEBA)).filter((r) => idRostro(r.sucursal, r.empleado) !== id).find((r) => Math.min(...d.flatMap((m) => r.descriptores.map((x) => distancia(m, x)))) < UMBRAL_DUPLICADO);
    if (otro) return error(res, 409, `Ese rostro ya está registrado como ${otro.empleado} (${otro.sucursal}).`);
    return true;
  }
  async function guardarRostro(res, { sucursal, nombre, descriptores: d, por }) {
    if (!(await activosDe(sucursal)).some((e) => e.sucursal === sucursal && e.nombre === nombre)) return error(res, 404, "No se encontró a esa persona en el personal activo.");
    const id = idRostro(sucursal, nombre);
    if (!(await revisarTomas(res, d, id))) return null;
    const { autorizado: _a, ...previo } = (await getItem("rostros", id)) || {};
    await upsertItem("rostros", id, { ...previo, id, sucursal, empleado: nombre, datos: cifrar(d.map(redondear)), registradoPor: por, registradoEn: new Date().toISOString() });
    return true;
  }

  // Estado de cada persona, para Alta de personal. Nunca incluye los datos del rostro.
  app.get("/api/rostro/estado", requireAuth, gestor, asyncRoute(async (req, res) => {
    await depurarBajas();
    res.json((await listCollection("rostros")).map((r) => {
      const legible = !!abrir(r);
      return { sucursal: r.sucursal, nombre: r.empleado, rostro: legible, repetir: !!r.datos && !legible, pin: !!r.pin, autorizado: autorizado(r) };
    }));
  }));
  // Antes de dar de alta a alguien: revisa su rostro sin guardarlo.
  app.post("/api/rostro/validar", requireAuth, gestor, asyncRoute(async (req, res) => {
    if (!limitar(res, `reg|${req.user.username}`)) return;
    if (await revisarTomas(res, req.body?.descriptores)) res.json({ ok: true });
  }));
  app.post("/api/rostro/registrar", requireAuth, gestor, asyncRoute(async (req, res) => {
    const b = req.body || {};
    if (!limitar(res, `reg|${req.user.username}`)) return;
    if (await guardarRostro(res, { sucursal: texto(b.sucursal), nombre: texto(b.nombre), descriptores: b.descriptores, por: req.user.username })) res.json({ ok: true });
  }));
  // Permite que la persona registre su rostro en el equipo de su lugar durante las siguientes 24 horas.
  app.post("/api/rostro/autorizar", requireAuth, gestor, asyncRoute(async (req, res) => {
    const sucursal = texto(req.body?.sucursal), nombre = texto(req.body?.nombre);
    if (!(await activosDe(sucursal)).some((e) => e.sucursal === sucursal && e.nombre === nombre)) return error(res, 404, "No se encontró a esa persona en el personal activo.");
    const id = idRostro(sucursal, nombre), previo = await getItem("rostros", id);
    await upsertItem("rostros", id, { ...(previo || {}), id, sucursal, empleado: nombre, autorizado: { por: req.user.username, hasta: new Date(Date.now() + HORAS_AUTORIZACION * 3600 * 1000).toISOString() } });
    res.json({ ok: true });
  }));
  app.post("/api/rostro/pin", requireAuth, gestor, asyncRoute(async (req, res) => {
    const sucursal = texto(req.body?.sucursal), nombre = texto(req.body?.nombre), pin = String(req.body?.pin || "");
    if (!/^\d{6}$/.test(pin)) return error(res, 400, "El PIN debe tener 6 números.");
    if (/^(\d)\1{5}$/.test(pin) || "01234567890".includes(pin) || "09876543210".includes(pin)) return error(res, 400, "Ese PIN es muy fácil de adivinar. Elige otro.");
    if (!(await activosDe(sucursal)).some((e) => e.sucursal === sucursal && e.nombre === nombre)) return error(res, 404, "No se encontró a esa persona en el personal activo.");
    const id = idRostro(sucursal, nombre), previo = await getItem("rostros", id), sal = crypto.randomBytes(16).toString("hex");
    await upsertItem("rostros", id, { ...(previo || {}), id, sucursal, empleado: nombre, pin: { sal, hash: hashPin(pin, sal), por: req.user.username, fecha: new Date().toISOString() } });
    fallosPin.delete(id);
    res.json({ ok: true });
  }));
  app.delete("/api/rostro/registro", requireAuth, gestor, asyncRoute(async (req, res) => {
    const id = idRostro(texto(req.body?.sucursal), texto(req.body?.nombre)), r = await getItem("rostros", id);
    if (!r) return error(res, 404, "No hay registro de esa persona.");
    const { datos, pin, autorizado: _a, registradoPor, registradoEn, ...resto } = r;
    if (req.body.que === "rostro" && pin) await upsertItem("rostros", id, { ...resto, pin });
    else if (req.body.que === "pin" && datos) await upsertItem("rostros", id, { ...resto, datos, registradoPor, registradoEn });
    else await deleteItem("rostros", id);
    res.json({ ok: true });
  }));

  // ---------------- Identificar y registrar la checada ----------------
  const fallosPin = new Map();
  async function identificar(res, lugar, b) {
    if (b.pin !== undefined) {
      const nombre = texto(b.nombre), sucursal = lugar === LUGAR_PRUEBA ? texto(b.sucursal) : lugar, id = idRostro(sucursal, nombre);
      const f = fallosPin.get(id), vigente = f && Date.now() - f.t < BLOQUEO_PIN_MS;
      if (vigente && f.n >= MAX_INTENTOS_PIN) return error(res, 429, "PIN bloqueado por 15 minutos por demasiados intentos.");
      const r = await getItem("rostros", id), activo = (await activosDe(sucursal)).some((e) => e.nombre === nombre);
      if (!r?.pin || !activo || !iguales(hashPin(b.pin, r.pin.sal), r.pin.hash)) { fallosPin.set(id, { n: vigente ? f.n + 1 : 1, t: Date.now() }); return error(res, 400, "PIN incorrecto."); }
      fallosPin.delete(id);
      return { empleado: nombre, via: "pin" };
    }
    const d = b.descriptores;
    if (!Array.isArray(d) || d.length !== 2 || !d.every(esDescriptor)) return error(res, 400, "La toma no salió bien. Inténtalo de nuevo.");
    const personas = await conRostro(lugar);
    if (!personas.length) return error(res, 409, "Todavía nadie tiene su rostro registrado aquí.");
    const r = buscarRostro(d, personas);
    if (r.error) { res.status(404).json({ error: r.error, ...(lugar === LUGAR_PRUEBA ? { parecido: r.distancia ?? null } : {}) }); return null; }
    return { empleado: r.persona.empleado, via: "rostro", parecido: r.distancia };
  }

  const pases = new Map(); // para "No soy yo": deshace la última checada durante un minuto
  async function checar(res, lugar, quien, extra, llave) {
    const { fecha, hora } = ahoraMx();
    const leer = async (f) => (await getItem("checadas", `chk|${lugar}|${f}|${quien.empleado}`));
    let doc = await leer(fecha), dia = fecha;
    // Turno que termina de madrugada: la salida es de la jornada de ayer.
    if (!doc?.entrada && hora < "06:00") {
      const ayer = ahoraMx(new Date(Date.now() - 24 * 3600 * 1000)).fecha, previo = await leer(ayer);
      if (previo?.entrada && !previo.salida && aMin(hora) + 1440 - aMin(previo.entrada) < 16 * 60) { doc = previo; dia = ayer; }
    }
    doc = doc || { id: `chk|${lugar}|${fecha}|${quien.empleado}`, sucursal: lugar, empleado: quien.empleado, fecha, entrada: "", salida: "", eventos: [] };
    const tipo = decidirChecada(doc, hora), base = { ok: true, empleado: quien.empleado, tipo };
    if (lugar === LUGAR_PRUEBA && quien.parecido != null) base.parecido = Math.round(quien.parecido * 1000) / 1000;
    if (tipo === "repetida") return res.json({ ...base, hora: doc.salida || doc.entrada, de: doc.salida ? "salida" : "entrada" });
    const antes = { entrada: doc.entrada, salida: doc.salida };
    doc[tipo] = hora;
    doc.eventos = [...(doc.eventos || []), { tipo, hora, fecha, via: quien.via, ...extra }].slice(-40);
    await upsertItem("checadas", doc.id, doc);
    const t = Date.now(), pase = crypto.randomUUID();
    for (const [k, v] of pases) if (v.expira < t) pases.delete(k);
    pases.set(pase, { id: doc.id, antes, tipo, hora, llave, expira: t + 60 * 1000 });
    res.json({ ...base, hora, dia, pase });
  }
  async function anular(req, res, llave) {
    const p = pases.get(req.body?.pase);
    if (!p || p.llave !== llave || p.expira < Date.now()) return error(res, 400, "Ya no se puede anular aquí. Avísale a tu encargado.");
    pases.delete(req.body.pase);
    const doc = await getItem("checadas", p.id);
    if (!doc || doc[p.tipo] !== p.hora) return error(res, 409, "Esa checada ya cambió. Avísale a tu encargado.");
    await upsertItem("checadas", p.id, { ...doc, ...p.antes, eventos: [...(doc.eventos || []), { tipo: "anulada", anula: p.tipo, hora: ahoraMx().hora }].slice(-40) });
    res.json({ ok: true });
  }

  // ---------------- Equipos (celular o tableta fija de un lugar) ----------------
  const vistaEquipo = (e) => ({ id: e.id, lugar: e.lugar, nombre: e.nombre, creadoPor: e.creadoPor, creadoEn: e.creadoEn, vinculado: !!e.llave, vinculadoEn: e.vinculadoEn || null, ultimoUso: e.ultimoUso || null, esperandoCodigo: !!e.codigo && e.codigoHasta > new Date().toISOString() });
  const ponerCodigo = (e) => { const codigo = nuevoCodigo(); return { codigo, equipo: { ...e, codigo: sha(codigo), codigoHasta: new Date(Date.now() + 15 * 60 * 1000).toISOString() } }; };
  const mostrarCodigo = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

  app.get("/api/asistencia/equipos", requireAuth, gestor, asyncRoute(async (req, res) => res.json((await listCollection("checador_equipos")).map(vistaEquipo))));
  app.post("/api/asistencia/equipos", requireAuth, dueno, asyncRoute(async (req, res) => {
    const lugar = texto(req.body?.lugar, 80), nombre = texto(req.body?.nombre, 60) || "Checador";
    if (!lugar) return error(res, 400, "Elige el lugar");
    const { codigo, equipo } = ponerCodigo({ id: crypto.randomUUID(), lugar, nombre, creadoPor: req.user.username, creadoEn: new Date().toISOString() });
    await upsertItem("checador_equipos", equipo.id, equipo);
    res.status(201).json({ equipo: vistaEquipo(equipo), codigo: mostrarCodigo(codigo) });
  }));
  // Código nuevo para volver a conectar un equipo. El que estaba conectado sigue funcionando hasta que se use.
  app.post("/api/asistencia/equipos/:id/codigo", requireAuth, dueno, asyncRoute(async (req, res) => {
    const e = await getItem("checador_equipos", req.params.id);
    if (!e) return error(res, 404, "No se encontró el equipo");
    const { codigo, equipo } = ponerCodigo(e);
    await upsertItem("checador_equipos", e.id, equipo);
    res.json({ equipo: vistaEquipo(equipo), codigo: mostrarCodigo(codigo) });
  }));
  app.delete("/api/asistencia/equipos/:id", requireAuth, dueno, asyncRoute(async (req, res) => { await deleteItem("checador_equipos", req.params.id); res.json({ ok: true }); }));

  app.post("/api/equipo/vincular", asyncRoute(async (req, res) => {
    if (!limitar(res, `vin|${ipCliente(req)}`, 10, 10 * 60 * 1000)) return;
    const c = limpiarCodigo(req.body?.codigo), h = sha(c), ahora = new Date().toISOString();
    const e = c.length === 8 ? (await listCollection("checador_equipos")).find((x) => x.codigo && iguales(x.codigo, h) && x.codigoHasta > ahora) : null;
    if (!e) return error(res, 400, "Código incorrecto o vencido. Pide uno nuevo.");
    const secreto = crypto.randomBytes(32).toString("base64url"), { codigo, codigoHasta, ...resto } = e;
    await upsertItem("checador_equipos", e.id, { ...resto, llave: sha(secreto), vinculadoEn: ahora, ultimoUso: ahora });
    res.json({ llave: `${e.id}.${secreto}`, lugar: e.lugar, nombre: e.nombre });
  }));
  const requireEquipo = asyncRouteMw(async (req, res, next) => {
    const [id, secreto] = String(req.headers["x-equipo"] || "").split(".");
    const e = id && secreto ? await getItem("checador_equipos", id) : null;
    if (!e?.llave || !iguales(e.llave, sha(secreto))) return error(res, 401, "Este equipo ya no está conectado.");
    if (!e.ultimoUso || Date.now() - new Date(e.ultimoUso).getTime() > 5 * 60 * 1000) await upsertItem("checador_equipos", e.id, { ...e, ultimoUso: new Date().toISOString() });
    req.equipo = e;
    next();
  });
  function asyncRouteMw(fn) { return (req, res, next) => fn(req, res, next).catch((err) => { console.error(err); res.status(500).json({ error: "Error del servidor" }); }); }

  // El equipo ya está identificado, así que un cambio de internet no detiene a nadie: se acepta y se marca para
  // revisión. Lo que sí se rechaza es checar con el equipo claramente fuera del lugar.
  async function revisarLugar(req, lugar, b) {
    if (lugar === LUGAR_PRUEBA) return { extra: {} };
    const cfg = await configDe(lugar), redes = redesAprobadas(cfg), avisos = [];
    if (redes.length && !redes.includes(ipClave(ipCliente(req)))) avisos.push("Otra red");
    if (cfg.exigirUbicacion && cfg.lat != null) {
      const lat = Number(b.lat), lng = Number(b.lng), precision = Number(b.precision);
      if (b.lat == null || !Number.isFinite(lat) || !Number.isFinite(lng) || !(precision <= 150)) avisos.push("Sin ubicación");
      else { const m = distanciaM(lat, lng, cfg.lat, cfg.lng); if (m > (cfg.radio || 150) + precision) return { error: `Este equipo está a ${m} m de ${lugar}. Solo funciona en su lugar.` }; }
    }
    return { extra: avisos.length ? { avisos } : {} };
  }

  app.get("/api/equipo/estado", requireEquipo, asyncRoute(async (req, res) => {
    const { lugar, nombre } = req.equipo, activos = new Set((await activosDe(lugar)).map((e) => idRostro(e.sucursal, e.nombre)));
    const suyos = (await listCollection("rostros")).filter((r) => activos.has(r.id));
    const persona = (r) => ({ nombre: r.empleado, sucursal: r.sucursal });
    const orden = (a, b) => a.nombre.localeCompare(b.nombre, "es");
    res.json({ lugar, nombre, prueba: lugar === LUGAR_PRUEBA, hayRostros: suyos.some((r) => abrir(r)), conPin: suyos.filter((r) => r.pin).map(persona).sort(orden), porRegistrar: suyos.filter(autorizado).map(persona).sort(orden) });
  }));
  // Con la primera toma: ¿se parece a alguien registrado aquí? Solo contesta sí o no; no registra nada.
  app.post("/api/equipo/conocido", requireEquipo, asyncRoute(async (req, res) => {
    const d = req.body?.descriptor;
    if (!limitar(res, `con|${req.equipo.id}`, 200)) return;
    if (!esDescriptor(d)) return error(res, 400, "La toma no salió bien.");
    const menor = Math.min(...(await conRostro(req.equipo.lugar)).flatMap((r) => r.descriptores.map((x) => distancia(d, x))));
    res.json({ conocido: menor <= UMBRAL_CONOCIDO, ...(req.equipo.lugar === LUGAR_PRUEBA && Number.isFinite(menor) ? { parecido: Math.round(menor * 1000) / 1000 } : {}) });
  }));
  app.post("/api/equipo/checar", requireEquipo, asyncRoute(async (req, res) => {
    const { id, lugar } = req.equipo, b = req.body || {};
    if (!limitar(res, `eq|${id}`, 150)) return;
    const l = await revisarLugar(req, lugar, b);
    if (l.error) return error(res, 403, l.error);
    const quien = await identificar(res, lugar, b);
    if (quien) await checar(res, lugar, quien, { ...l.extra, equipo: id }, `eq|${id}`);
  }));
  app.post("/api/equipo/anular", requireEquipo, asyncRoute((req, res) => anular(req, res, `eq|${req.equipo.id}`)));
  app.post("/api/equipo/registrar", requireEquipo, asyncRoute(async (req, res) => {
    const { id, lugar } = req.equipo, b = req.body || {}, nombre = texto(b.nombre), sucursal = lugar === LUGAR_PRUEBA ? texto(b.sucursal) : lugar;
    if (!limitar(res, `eq|${id}`, 150)) return;
    const r = await getItem("rostros", idRostro(sucursal, nombre));
    if (!autorizado(r)) return error(res, 403, "Este registro no está autorizado o ya venció. Pídelo de nuevo.");
    if (await guardarRostro(res, { sucursal, nombre, descriptores: b.descriptores, por: `${r.autorizado.por} (en el equipo)` })) res.json({ ok: true });
  }));

  // ---------------- Registro de asistencia (Control financiero) ----------------
  app.get("/api/asistencia/registro", requireAuth, gestor, asyncRoute(async (req, res) => {
    const desde = String(req.query.desde || ""), hasta = String(req.query.hasta || "");
    if (!FECHA_RE.test(desde) || !FECHA_RE.test(hasta) || desde > hasta) return error(res, 400, "Fechas inválidas");
    res.json({
      hoy: ahoraMx().fecha,
      checadas: (await listCollection("checadas")).filter((c) => c.fecha >= desde && c.fecha <= hasta),
      // Sin sueldos ni bonos: esta pantalla no los necesita.
      personal: (await empleados()).map((e) => ({ nombre: e.nombre, sucursal: e.sucursal, puesto: e.puesto || "", fechaAlta: e.fechaAlta || null, fechaBaja: e.fechaBaja || null, horaEntrada: e.horaEntrada || null, horaSalida: e.horaSalida || null, diasLaborales: e.diasLaborales || null })),
    });
  }));
  // Corregir una jornada: solo los dueños, con motivo; se conserva lo que decía antes.
  app.put("/api/asistencia/checada", requireAuth, dueno, asyncRoute(async (req, res) => {
    const b = req.body || {}, lugar = texto(b.sucursal), empleado = texto(b.empleado), motivo = texto(b.motivo, 200), entrada = String(b.entrada || ""), salida = String(b.salida || "");
    if (!lugar || !empleado || !FECHA_RE.test(b.fecha || "") || b.fecha > ahoraMx().fecha) return error(res, 400, "Faltan datos");
    if ((entrada && !HORA_RE.test(entrada)) || (salida && !HORA_RE.test(salida))) return error(res, 400, "Escribe las horas completas (HH:MM)");
    if (salida && !entrada) return error(res, 400, "Falta la hora de entrada");
    if (!motivo) return error(res, 400, "Escribe el motivo de la corrección");
    const id = `chk|${lugar}|${b.fecha}|${empleado}`;
    const doc = (await getItem("checadas", id)) || { id, sucursal: lugar, empleado, fecha: b.fecha, entrada: "", salida: "", eventos: [] };
    if ((doc.entrada || "") === entrada && (doc.salida || "") === salida) return error(res, 400, "No cambiaste ninguna hora");
    const nuevo = { ...doc, entrada, salida, correcciones: [...(doc.correcciones || []), { por: req.user.username, en: new Date().toISOString(), motivo, antes: { entrada: doc.entrada || "", salida: doc.salida || "" }, despues: { entrada, salida } }] };
    await upsertItem("checadas", id, nuevo);
    res.json(nuevo);
  }));
  app.delete("/api/asistencia/pruebas", requireAuth, dueno, asyncRoute(async (req, res) => {
    const p = (await listCollection("checadas")).filter((c) => c.sucursal === LUGAR_PRUEBA);
    for (const c of p) await deleteItem("checadas", c.id);
    res.json({ borradas: p.length });
  }));
}
