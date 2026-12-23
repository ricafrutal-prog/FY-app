import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getUsername } from "./auth";
import { usePersistedCollection, usePersistedList } from "./hooks/persistence";

/* ============================================================
   COMPRAS › Desarrollo de proveedores y optimización de costos
   Colecciones: dp_investigaciones (un expediente por investigación), dp_proveedores (directorio),
   lista dp_config (roles por usuario y plazos de alertas).
   El servidor impide borrar registros con actividad y que alguien que no sea DUENOS apruebe/rechace propuestas.
   ============================================================ */

const DUENOS = ["administrador_ricardo", "administrador_ramiro", "administrador_carlos", "administrador_mateo"];
const ESTADOS = ["Pendiente de iniciar", "Recopilando información", "Buscando proveedores", "Esperando cotizaciones", "En comparación", "En pruebas", "En revisión", "Pendiente de autorización", "Aprobada", "En implementación", "En comprobación de resultados", "Cerrada con mejora", "Cerrada sin mejora", "Cancelada"];
const ESTADOS_CERRADOS = ["Cerrada con mejora", "Cerrada sin mejora", "Cancelada"];
const PRIORIDADES = ["Crítica", "Alta", "Media", "Baja"];
const MOTIVOS = ["Reducción de costos", "Desabasto", "Incremento de precios", "Búsqueda de proveedor alternativo", "Problemas de calidad", "Incumplimiento de proveedor", "Dependencia de proveedor único", "Mejora de condiciones comerciales", "Búsqueda de producto sustituto", "Producto nuevo", "Otro"];
const TIPOS_PRODUCTO = ["Materia prima", "Alimento", "Empaque", "Desechable", "Producto administrativo", "Refacción", "Maquinaria", "Servicio", "Otro"];
const ESTADOS_PROV = ["Prospecto", "En evaluación", "Validado", "Activo", "Inactivo", "Descartado"];
const ESTADOS_CONTACTO = ["Pendiente de contactar", "Contactado", "Esperando respuesta", "Cotización solicitada", "Cotización recibida", "Sin respuesta", "Sin disponibilidad", "No cumple especificaciones", "Descartado"];
const RESULTADOS_PRUEBA = ["Pendiente", "En prueba", "Aprobado", "Aprobado con condiciones", "Rechazado", "No requiere prueba"];
const ROLES = { supervisor: "Supervisor", auditor: "Auditor", compras: "Compras", analista: "Analista", direccion: "Dirección", usuaria: "Área usuaria", tesoreria: "Bancos/Tesorería" };
const PLAZOS_DEF = { critica: 24, ordinaria: 3, aviso: 3 }; // horas sin avance (crítica), días hábiles (ordinaria), días de aviso antes de fechas

const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const ahoraISO = () => new Date().toISOString();
const sumaDias = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtF = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
const fmtFH = (iso) => (iso ? `${fmtF(iso)} ${new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}` : "—");
const num = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const pesos = (n) => (n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 2 }));
const pct = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })}%`);
const nuevoId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const diasHabilesEntre = (desdeISO, hasta = new Date()) => { let n = 0; const d = new Date(desdeISO); d.setHours(0, 0, 0, 0); const h = new Date(hasta); h.setHours(0, 0, 0, 0); for (d.setDate(d.getDate() + 1); d <= h; d.setDate(d.getDate() + 1)) { const w = d.getDay(); if (w !== 0 && w !== 6) n++; } return n; };

/* ---------- Cálculos ---------- */
// Costo por unidad comparable de una cotización (sin impuestos; el IVA se muestra aparte).
function costoCotizacion(c) {
  const contenido = num(c.contenido) || 1;
  const base = (num(c.precioPres) / contenido) * (1 - num(c.descuentoPct) / 100);
  const cant = num(c.cantidad) || 0; // en unidades comparables
  const extras = num(c.envio) + num(c.otros);
  const extraUnit = cant > 0 ? extras / cant : 0;
  const total = base + extraUnit;
  const minimo = num(c.minimo);
  return { precioUnit: base, envioUnit: num(c.envio) && cant ? num(c.envio) / cant : 0, otrosUnit: num(c.otros) && cant ? num(c.otros) / cant : 0, total, inversion: Math.max(minimo, cant) * total, ivaUnit: base * (num(c.ivaPct) / 100) };
}
const costoSolucion = (s) => {
  const sub = (s.conceptos || []).reduce((t, c) => t + num(c.cantidad || 1) * num(c.costo), 0);
  const merma = num(s.mermaPct);
  return merma > 0 && merma < 100 ? sub / (1 - merma / 100) : sub;
};
const costoActual = (inv) => {
  const a = inv.actual || {};
  const sol = inv.solActual && (inv.solActual.conceptos || []).length ? costoSolucion(inv.solActual) : 0;
  if (num(a.costoTotalUnit)) return num(a.costoTotalUnit);
  if (sol) return sol;
  const ult = num(a.ultimoPrecio);
  return ult ? ult + num(a.envioUnit) + num(a.otrosUnit) : 0;
};
function ahorroDe(inv, costoNuevo, inversion = 0) {
  const act = costoActual(inv);
  const consumo = num(inv.actual?.consumoMensual);
  if (!act || !costoNuevo) return { unit: null, pct: null, mensual: null, anual: null, payback: null };
  const unit = act - costoNuevo;
  const mensual = unit * consumo;
  const meses = num(inv.actual?.mesesAnual) || 12;
  return { unit, pct: (unit / act) * 100, mensual, anual: mensual * meses, payback: num(inversion) > 0 && mensual > 0 ? num(inversion) / mensual : null };
}
// Alternativas comparables de una investigación: cotizaciones + soluciones alternativas.
function alternativasDe(inv) {
  const cot = (inv.cotizaciones || []).filter((c) => !c.reemplazada).map((c) => { const k = costoCotizacion(c); return { key: `c:${c.id}`, tipo: "Cotización", nombre: `${c.proveedor || "—"}${c.version > 1 ? ` (v${c.version})` : ""}`, costo: k.total, k, c, inversion: k.inversion }; });
  const sol = (inv.alternativas || []).map((s) => ({ key: `s:${s.id}`, tipo: "Solución", nombre: s.nombre || "Solución", costo: costoSolucion(s), s, inversion: num(s.inversion) }));
  return [...cot, ...sol].filter((a) => a.costo > 0).map((a) => ({ ...a, ahorro: ahorroDe(inv, a.costo, a.inversion) }));
}
// Una sola alternativa por investigación entra a los indicadores: la propuesta vigente o, si no hay, la de menor costo.
function ahorroConsolidado(inv) {
  const alts = alternativasDe(inv);
  const vig = (inv.propuestas || []).filter((p) => !["Reemplazada", "Rechazada"].includes(p.estado)).slice(-1)[0];
  const elegida = vig ? alts.find((a) => a.key === vig.alternativa) : [...alts].sort((a, b) => a.costo - b.costo)[0];
  const potencial = elegida?.ahorro || {};
  const aprobado = vig && ["Aprobada", "Aprobada por Dirección"].includes(vig.estado) ? potencial : {};
  const real = (inv.implementaciones || []).filter((i) => i.validadoPor).reduce((t, i) => t + ahorroRealDe(i), 0);
  return { potencialMensual: Math.max(0, potencial.mensual || 0), potencialAnual: Math.max(0, potencial.anual || 0), aprobadoAnual: Math.max(0, aprobado.anual || 0), real, elegida, propuesta: vig };
}
const ahorroRealDe = (i) => { const cant = num(i.cantidad); if (!cant) return 0; const realUnit = (num(i.precioPagado) * cant + num(i.costosAdicionales)) / cant; return (num(i.referencia) - realUnit) * cant; };
const vencida = (inv) => !ESTADOS_CERRADOS.includes(inv.estado) && inv.compromiso && inv.compromiso < hoyISO();

/* ---------- Roles y permisos ---------- */
function useRoles(config) {
  const u = getUsername();
  const asignados = (config || []).filter((x) => x && x.k === "usuario" && x.usuario === u).map((x) => x.rol);
  const roles = new Set(asignados);
  if (DUENOS.includes(u)) { roles.add("supervisor"); roles.add("direccion"); }
  if (u === "jesus_segura" && !asignados.length) roles.add("auditor");
  const tiene = (...r) => r.some((x) => roles.has(x));
  return {
    roles, u,
    crear: tiene("supervisor"), editarInv: tiene("supervisor", "auditor"), situacion: tiene("supervisor", "auditor", "compras", "analista"),
    pruebas: tiene("supervisor", "auditor", "usuaria"), decidir: tiene("supervisor", "direccion") && DUENOS.includes(u), implementar: tiene("supervisor", "compras"),
    validarAhorro: tiene("supervisor", "analista"), tesoreria: tiene("supervisor", "tesoreria"), config: DUENOS.includes(u), lectura: roles.size > 0 || true,
  };
}

/* ---------- Piezas de interfaz ---------- */
function Modal({ T, titulo, onCerrar, children, ancho = 760 }) {
  return createPortal(
    <div onClick={onCerrar} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: T.card, color: T.ink, borderRadius: 16, width: ancho, maxWidth: "96vw", maxHeight: "92vh", overflowY: "auto", padding: 22, border: `1px solid ${T.line}`, boxShadow: "0 20px 60px rgba(0,0,0,.4)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{titulo}</div>
          <button onClick={onCerrar} style={{ border: "none", background: "none", cursor: "pointer", color: T.muted, fontSize: 22, lineHeight: 1 }}>×</button>
        </div>
        {children}
      </div>
    </div>, document.body);
}

// Formulario genérico a partir de una lista de campos.
function Formulario({ T, sx, campos, inicial, onGuardar, onCancelar, textoGuardar = "Guardar", validar }) {
  const [v, setV] = useState(() => ({ ...inicial }));
  const [err, setErr] = useState("");
  const set = (k, val) => setV((p) => ({ ...p, [k]: val }));
  const guardar = () => {
    const falta = campos.find((c) => c.req && !String(v[c.k] ?? "").trim());
    if (falta) return setErr(`Falta: ${falta.label}`);
    const e2 = validar ? validar(v) : "";
    if (e2) return setErr(e2);
    onGuardar(v);
  };
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
        {campos.map((c) => (
          <label key={c.k} style={{ display: "block", gridColumn: c.ancho ? "1 / -1" : undefined }}>
            <div style={{ fontSize: 11.5, color: T.muted, marginBottom: 4, fontWeight: 600 }}>{c.label}{c.req ? " *" : ""}</div>
            {c.tipo === "select" ? (
              <select className="sel" style={sx.sel} value={v[c.k] ?? ""} onChange={(e) => set(c.k, e.target.value)}><option value="">—</option>{c.opciones.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}</select>
            ) : c.tipo === "area" ? (
              <textarea className="sel" style={{ ...sx.sel, minHeight: 64, resize: "vertical" }} value={v[c.k] ?? ""} onChange={(e) => set(c.k, e.target.value)} />
            ) : c.tipo === "check" ? (
              <input type="checkbox" checked={!!v[c.k]} onChange={(e) => set(c.k, e.target.checked)} />
            ) : (
              <input className="sel" style={sx.sel} type={c.tipo || "text"} step={c.tipo === "number" ? "any" : undefined} value={v[c.k] ?? ""} onChange={(e) => set(c.k, e.target.value)} list={c.lista} placeholder={c.ph} />
            )}
          </label>
        ))}
      </div>
      {err && <div style={{ color: T.bad, fontSize: 12.5, marginTop: 10 }}>{err}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button className="actbtn" onClick={onCancelar} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Cancelar</button>
        <button className="actbtn" onClick={guardar} style={{ ...sx.actbtn, background: T.brand }}>{textoGuardar}</button>
      </div>
    </div>
  );
}

const Chip = ({ T, texto, color, fondo }) => <span style={{ display: "inline-block", fontSize: 11, fontWeight: 700, padding: "2px 10px", borderRadius: 99, color: color || T.ink, background: fondo || T.lineSoft, whiteSpace: "nowrap" }}>{texto}</span>;
const colorPrioridad = (T, p) => (p === "Crítica" ? { color: T.bad, fondo: T.badSoft } : p === "Alta" ? { color: T.warn, fondo: T.warnSoft } : p === "Media" ? { color: T.brand, fondo: T.brandSoft } : { color: T.muted, fondo: T.lineSoft });
const colorEstado = (T, e) => (e === "Cerrada con mejora" ? { color: T.ok, fondo: T.okSoft } : ESTADOS_CERRADOS.includes(e) ? { color: T.muted, fondo: T.lineSoft } : e === "Pendiente de autorización" ? { color: T.warn, fondo: T.warnSoft } : e === "Aprobada" ? { color: T.ok, fondo: T.okSoft } : { color: T.brand, fondo: T.brandSoft });

// Tabla de registros con botón de editar.
function TablaRegistros({ T, sx, columnas, filas, onEditar, vacio, puedeEditar = true, extra }) {
  if (!filas.length) return <div style={sx.empty}>{vacio}</div>;
  const th = { padding: "8px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.04em", background: T.paper, borderBottom: `1px solid ${T.line}`, whiteSpace: "nowrap" };
  const td = { padding: "9px 10px", fontSize: 12.5, borderTop: `1px solid ${T.lineSoft}`, verticalAlign: "top" };
  return (
    <div style={{ overflowX: "auto", border: `1px solid ${T.line}`, borderRadius: 10 }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{columnas.map((c) => <th key={c.t} style={th}>{c.t}</th>)}<th style={th} /></tr></thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.id}>
              {columnas.map((c) => <td key={c.t} style={td}>{c.v(f)}</td>)}
              <td style={{ ...td, whiteSpace: "nowrap" }}>{extra && extra(f)}{puedeEditar && <button className="actbtn" onClick={() => onEditar(f)} style={{ ...sx.actbtn, fontSize: 11, padding: "4px 10px", background: T.card, color: T.ink, border: `1px solid ${T.line}`, marginLeft: 6 }}>Editar</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================
   COMPONENTE PRINCIPAL
   ============================================================ */
export default function DesarrolloProveedores({ onCerrarSesion, AccountMenu, sx, T }) {
  const [invs, setInvs, invsListas] = usePersistedCollection("dp_investigaciones");
  const [provs, setProvs, provsListos] = usePersistedCollection("dp_proveedores");
  const [config, setConfig] = usePersistedList("dp_config", []);
  const P = useRoles(config);
  const plazos = { ...PLAZOS_DEF, ...(config.find((x) => x && x.k === "plazos") || {}) };
  const [vista, setVista] = useState("panel");
  const [abierta, setAbierta] = useState(null);
  const [nueva, setNueva] = useState(false);
  const listos = invsListas && provsListos;

  const guardarInv = (inv, actividad, comentario, extra = {}) => {
    const ahora = ahoraISO();
    const bit = actividad ? [...(inv.bitacora || []), { id: nuevoId("b"), fecha: ahora, usuario: P.u, actividad, comentario: comentario || "", ...extra }] : inv.bitacora || [];
    const sig = { ...inv, bitacora: bit, ultimoAvance: actividad ? ahora : inv.ultimoAvance, actualizadoEn: ahora };
    setInvs((prev) => (prev.some((x) => x.id === sig.id) ? prev.map((x) => (x.id === sig.id ? sig : x)) : [...prev, sig]));
    return sig;
  };
  const crearInv = (v) => {
    const max = invs.reduce((m, x) => Math.max(m, parseInt(String(x.folio || "").replace(/\D/g, ""), 10) || 0), 0);
    const folio = `INV-${String(max + 1).padStart(4, "0")}`;
    const inv = { id: folio, folio, creadoEn: ahoraISO(), creadoPor: P.u, solicitante: P.u, estado: "Pendiente de iniciar", inicio: hoyISO(), motivos: [], ...v, bitacora: [] };
    guardarInv(inv, "Investigación creada", `Prioridad ${v.prioridad}. Responsable: ${v.responsable || "—"}.`);
    setNueva(false); setAbierta(folio);
  };
  const sembrar = () => {
    const base = (folio, extra) => ({ id: folio, folio, creadoEn: ahoraISO(), creadoPor: P.u, solicitante: "administrador_ricardo", responsable: "jesus_segura", estado: "Pendiente de iniciar", inicio: hoyISO(), bitacora: [], ...extra });
    if (!invs.some((x) => x.id === "INV-0001")) guardarInv(base("INV-0001", {
      producto: "Charolas para fresa", categoria: "Empaque", prioridad: "Crítica", motivos: ["Desabasto", "Reducción de costos"],
      problema: "Compra de fresa encharolada a aproximadamente $60 por kg (dato aproximado, por validar). Existe la posibilidad de comprar fresa a granel a aproximadamente $30 por kg y encharolar internamente.",
      objetivo: "Encontrar una solución de empaque y abastecimiento que permita reducir el costo total manteniendo la calidad requerida.",
      compromiso: sumaDias(hoyISO(), 7), proxima: { actividad: "Primer avance de la investigación", responsable: "jesus_segura", fecha: sumaDias(hoyISO(), 1) },
      solActual: { nombre: "Fresa encharolada (compra actual)", conceptos: [{ id: nuevoId("k"), concepto: "Fresa encharolada (aprox., por validar)", cantidad: 1, costo: 60 }], mermaPct: 0 },
      alternativas: [{ id: nuevoId("s"), nombre: "Fresa a granel + charolas + encharolado interno", inversion: 0, mermaPct: 0, conceptos: [{ id: nuevoId("k"), concepto: "Fresa a granel (aprox., por validar)", cantidad: 1, costo: 30 }, { id: nuevoId("k"), concepto: "Charola (pendiente de cotizar)", cantidad: 1, costo: 0 }, { id: nuevoId("k"), concepto: "Mano de obra (pendiente)", cantidad: 1, costo: 0 }, { id: nuevoId("k"), concepto: "Merma (pendiente)", cantidad: 1, costo: 0 }] }],
    }), "Investigación inicial cargada", "Datos de $60/kg y $30/kg son aproximados; el resto queda pendiente de captura.");
    if (!invs.some((x) => x.id === "INV-0002")) guardarInv(base("INV-0002", {
      producto: "Nuez", categoria: "Materia prima", prioridad: "Alta", motivos: ["Reducción de costos", "Búsqueda de proveedor alternativo"],
      problema: "Optimización de costos y desarrollo de proveedores alternativos de nuez.", objetivo: "Encontrar mejores condiciones de adquisición manteniendo la calidad requerida.",
      compromiso: sumaDias(hoyISO(), 14), proxima: { actividad: "Solicitar histórico a Rubén y especificaciones/condiciones a Ana", responsable: "jesus_segura", fecha: sumaDias(hoyISO(), 2) },
    }), "Investigación inicial cargada", "Pendiente: información histórica (Rubén) y especificaciones/condiciones comerciales (Ana).");
  };

  const inv = abierta ? invs.find((x) => x.id === abierta) : null;
  const secciones = [["panel", "Panel general"], ["inv", "Investigaciones"], ["prov", "Directorio de proveedores"], ["cot", "Cotizaciones y comparativos"], ["prop", "Propuestas y autorizaciones"], ["impl", "Implementación y ahorros"], ["rep", "Reportes"], ...(P.config ? [["cfg", "Configuración"]] : [])];

  const props = { T, sx, invs, provs, setProvs, guardarInv, P, plazos, abrir: (id) => { setAbierta(id); setVista("inv"); } };
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <header style={sx.header} className="noprint">
        <div>
          <div style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 15 }}>Desarrollo de proveedores</div>
          <div style={{ fontSize: 11, color: T.muted, letterSpacing: "0.04em", textTransform: "uppercase" }}>Compras · Optimización de costos</div>
        </div>
        <AccountMenu onCerrarSesion={onCerrarSesion} />
      </header>
      <main style={sx.main}>
        <div className="noprint" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
          {secciones.map(([k, t]) => (
            <button key={k} onClick={() => { setVista(k); setAbierta(null); }} style={{ border: `1px solid ${vista === k ? T.ink : T.line}`, background: vista === k ? T.ink : T.card, color: vista === k ? T.card : T.ink, fontSize: 12.5, fontWeight: 600, padding: "7px 14px", borderRadius: 99, cursor: "pointer", fontFamily: "inherit" }}>{t}</button>
          ))}
        </div>
        {!listos ? <div style={sx.empty}>Cargando datos…</div> : (
          <>
            {vista === "panel" && <Panel {...props} onNueva={() => { setVista("inv"); setNueva(true); }} sembrar={sembrar} />}
            {vista === "inv" && (inv ? <Expediente {...props} inv={inv} onVolver={() => setAbierta(null)} /> : <ListaInvestigaciones {...props} onNueva={() => setNueva(true)} />)}
            {vista === "prov" && <Directorio {...props} />}
            {vista === "cot" && <CotizacionesGlobal {...props} />}
            {vista === "prop" && <PropuestasGlobal {...props} />}
            {vista === "impl" && <ImplementacionGlobal {...props} />}
            {vista === "rep" && <Reportes {...props} />}
            {vista === "cfg" && P.config && <Configuracion T={T} sx={sx} config={config} setConfig={setConfig} plazos={plazos} />}
          </>
        )}
      </main>
      {nueva && (
        <Modal T={T} titulo="Nueva investigación" onCerrar={() => setNueva(false)}>
          <div style={{ fontSize: 12, color: T.muted, marginBottom: 12 }}>Solo lo básico; el resto se captura después en el expediente. Se asigna folio automático.</div>
          <Formulario T={T} sx={sx} onCancelar={() => setNueva(false)} onGuardar={crearInv} textoGuardar="Crear"
            inicial={{ prioridad: "Media", responsable: "jesus_segura" }}
            campos={[
              { k: "producto", label: "Producto", req: true }, { k: "prioridad", label: "Prioridad", tipo: "select", opciones: PRIORIDADES, req: true },
              { k: "responsable", label: "Responsable de investigación", req: true, lista: "dp-usuarios" }, { k: "categoria", label: "Categoría", tipo: "select", opciones: TIPOS_PRODUCTO },
              { k: "compromiso", label: "Fecha compromiso", tipo: "date", req: true }, { k: "area", label: "Área solicitante" },
              { k: "problema", label: "Descripción del problema", tipo: "area", ancho: true }, { k: "objetivo", label: "Objetivo", tipo: "area", ancho: true },
            ]} />
        </Modal>
      )}
      <datalist id="dp-usuarios">{[...new Set([...DUENOS, "jesus_segura", ...config.filter((x) => x && x.k === "usuario").map((x) => x.usuario)])].map((u) => <option key={u} value={u} />)}</datalist>
    </div>
  );
}

/* ---------- Panel general ---------- */
function alertasDe(invs, plazos) {
  const hoy = hoyISO(), out = [];
  invs.filter((i) => !ESTADOS_CERRADOS.includes(i.estado)).forEach((i) => {
    const ult = i.ultimoAvance || i.creadoEn;
    if (i.prioridad === "Crítica" && ult && (Date.now() - new Date(ult).getTime()) / 36e5 > plazos.critica) out.push({ inv: i, texto: `Crítica sin avances en más de ${plazos.critica} h`, nivel: "bad" });
    else if (i.prioridad !== "Crítica" && ult && diasHabilesEntre(ult) > plazos.ordinaria) out.push({ inv: i, texto: `Sin avances en más de ${plazos.ordinaria} días hábiles`, nivel: "warn" });
    if (vencida(i)) out.push({ inv: i, texto: `Vencida (compromiso ${fmtF(i.compromiso)})`, nivel: "bad" });
    else if (i.compromiso && i.compromiso <= sumaDias(hoy, plazos.aviso)) out.push({ inv: i, texto: `Fecha compromiso cercana (${fmtF(i.compromiso)})`, nivel: "warn" });
    (i.cotizaciones || []).filter((c) => !c.reemplazada && c.vence && c.vence >= hoy && c.vence <= sumaDias(hoy, plazos.aviso)).forEach((c) => out.push({ inv: i, texto: `Cotización de ${c.proveedor} vence ${fmtF(c.vence)}`, nivel: "warn" }));
    (i.propuestas || []).forEach((p) => {
      if (p.estado === "En revisión") out.push({ inv: i, texto: "Propuesta pendiente de revisión", nivel: "warn" });
      if (p.estado === "Pendiente de autorización") out.push({ inv: i, texto: "Propuesta pendiente de autorización", nivel: "warn" });
      if (["Aprobada", "Aprobada por Dirección"].includes(p.estado) && !(i.implementaciones || []).length && p.compromisoCompra && p.compromisoCompra < hoy) out.push({ inv: i, texto: "Propuesta aprobada sin implementar fuera de fecha", nivel: "bad" });
    });
    (i.implementaciones || []).filter((m) => num(m.precioAutorizado) && num(m.precioPagado) > num(m.precioAutorizado)).forEach((m) => out.push({ inv: i, texto: `Precio pagado (${pesos(num(m.precioPagado))}) mayor al autorizado`, nivel: "bad" }));
    if (i.bloqueo) out.push({ inv: i, texto: `Bloqueada: ${i.bloqueo.motivo} (depende de ${i.bloqueo.dependeDe || "—"})`, nivel: "warn" });
    if ((i.motivos || []).includes("Desabasto") && !(i.cotizaciones || []).length && !["Pendiente de iniciar"].includes(i.estado)) out.push({ inv: i, texto: "Riesgo de desabasto: sin alternativas cotizadas", nivel: "warn" });
  });
  return out;
}

function Panel({ T, sx, invs, provs, plazos, abrir, P, onNueva, sembrar }) {
  const [f, setF] = useState({ resp: "", cat: "", pri: "", desde: "", hasta: "" });
  const lista = invs.filter((i) => (!f.resp || i.responsable === f.resp) && (!f.cat || i.categoria === f.cat) && (!f.pri || i.prioridad === f.pri) && (!f.desde || (i.inicio || "") >= f.desde) && (!f.hasta || (i.inicio || "") <= f.hasta));
  const abiertas = lista.filter((i) => !ESTADOS_CERRADOS.includes(i.estado));
  const con = lista.map((i) => ({ i, a: ahorroConsolidado(i) }));
  const propsAll = lista.flatMap((i) => (i.propuestas || []).map((p) => ({ i, p })));
  const cumpl = lista.filter((i) => ESTADOS_CERRADOS.includes(i.estado) && i.cerradaEn);
  const aTiempo = cumpl.filter((i) => !i.compromiso || i.cerradaEn.slice(0, 10) <= i.compromiso).length;
  const kpis = [
    ["Pendientes", abiertas.filter((i) => i.estado === "Pendiente de iniciar").length], ["En proceso", abiertas.filter((i) => i.estado !== "Pendiente de iniciar").length],
    ["Críticas", abiertas.filter((i) => i.prioridad === "Crítica").length, "bad"], ["Vencidas", abiertas.filter(vencida).length, "bad"],
    ["Propuestas por revisar", propsAll.filter((x) => x.p.estado === "En revisión").length], ["Propuestas por autorizar", propsAll.filter((x) => x.p.estado === "Pendiente de autorización").length],
    ["Aprobadas sin implementar", propsAll.filter((x) => ["Aprobada", "Aprobada por Dirección"].includes(x.p.estado) && !(x.i.implementaciones || []).length).length],
    ["Proveedores alternativos validados", provs.filter((p) => ["Validado", "Activo"].includes(p.estado)).length],
    ["Ahorro potencial mensual", pesos(con.reduce((t, x) => t + x.a.potencialMensual, 0)), "ok"], ["Ahorro potencial anual", pesos(con.reduce((t, x) => t + x.a.potencialAnual, 0)), "ok"],
    ["Ahorro real comprobado", pesos(con.reduce((t, x) => t + x.a.real, 0)), "ok"], ["Cumplimiento de fechas", cumpl.length ? pct((aTiempo / cumpl.length) * 100) : "—"],
  ];
  const alertas = alertasDe(lista, plazos);
  const sel = { ...sx.sel, width: "auto", fontSize: 12.5, padding: "7px 10px" };
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Panel general</h1>
        <div style={{ display: "flex", gap: 8 }}>
          {!invs.some((x) => x.id === "INV-0001") || !invs.some((x) => x.id === "INV-0002") ? <button className="actbtn" onClick={sembrar} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Cargar INV-0001 y INV-0002</button> : null}
          {P.crear && <button className="actbtn" onClick={onNueva} style={{ ...sx.actbtn, background: T.brand }}>+ Nueva investigación</button>}
        </div>
      </div>
      <div className="noprint" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <select className="sel" style={sel} value={f.resp} onChange={(e) => setF({ ...f, resp: e.target.value })}><option value="">Todos los responsables</option>{[...new Set(invs.map((i) => i.responsable).filter(Boolean))].map((r) => <option key={r}>{r}</option>)}</select>
        <select className="sel" style={sel} value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })}><option value="">Todas las categorías</option>{TIPOS_PRODUCTO.map((r) => <option key={r}>{r}</option>)}</select>
        <select className="sel" style={sel} value={f.pri} onChange={(e) => setF({ ...f, pri: e.target.value })}><option value="">Todas las prioridades</option>{PRIORIDADES.map((r) => <option key={r}>{r}</option>)}</select>
        <label style={{ fontSize: 12, color: T.muted }}>Inicio desde <input className="sel" style={sel} type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} /></label>
        <label style={{ fontSize: 12, color: T.muted }}>hasta <input className="sel" style={sel} type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} /></label>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10, marginBottom: 18 }}>
        {kpis.map(([t, v, c]) => (
          <div key={t} style={{ ...sx.repCard, padding: "12px 14px" }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.04em" }}>{t}</div>
            <strong style={{ fontSize: 22, color: c === "bad" && v ? T.bad : c === "ok" ? T.ok : T.ink }}>{v}</strong>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 11.5, color: T.muted, marginBottom: 18 }}>Ahorro potencial = la alternativa elegida o, si aún no hay propuesta, la de menor costo (una sola por investigación, nunca se suman alternativas de una misma necesidad). El ahorro real solo cuenta compras validadas por el analista.</div>
      {alertas.length > 0 && (
        <div style={{ ...sx.repCard, marginBottom: 18 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Alertas ({alertas.length})</div>
          <div style={{ display: "grid", gap: 6 }}>
            {alertas.map((a, k) => (
              <div key={k} onClick={() => abrir(a.inv.id)} style={{ cursor: "pointer", display: "flex", gap: 10, alignItems: "center", fontSize: 12.5 }}>
                <span style={{ width: 8, height: 8, borderRadius: 99, background: a.nivel === "bad" ? T.bad : T.warn }} />
                <strong>{a.inv.folio}</strong><span>{a.inv.producto}</span><span style={{ color: T.muted }}>· {a.texto}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <TablaInv T={T} sx={sx} lista={lista} abrir={abrir} />
    </div>
  );
}

function TablaInv({ T, sx, lista, abrir }) {
  if (!lista.length) return <div style={sx.empty}>Aún no hay investigaciones. Crea una con "+ Nueva investigación".</div>;
  const th = { padding: "8px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", background: T.paper, borderBottom: `1px solid ${T.line}`, whiteSpace: "nowrap" };
  const td = { padding: "10px", fontSize: 12.5, borderTop: `1px solid ${T.lineSoft}`, verticalAlign: "top" };
  return (
    <div style={{ overflowX: "auto", border: `1px solid ${T.line}`, borderRadius: 12 }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{["Folio", "Producto", "Prioridad", "Responsable", "Estado", "Prov. contactados", "Cotizaciones", "Ahorro potencial (mes)", "Fecha compromiso", "Último avance", "Siguiente actividad"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>
          {lista.map((i) => {
            const a = ahorroConsolidado(i), pc = colorPrioridad(T, i.prioridad), ce = colorEstado(T, i.estado);
            return (
              <tr key={i.id} onClick={() => abrir(i.id)} style={{ cursor: "pointer" }}>
                <td style={{ ...td, fontWeight: 700 }}>{i.folio}</td>
                <td style={td}>{i.producto}{i.bloqueo && <Chip T={T} texto="Bloqueada" color={T.warn} fondo={T.warnSoft} />}</td>
                <td style={td}><Chip T={T} texto={i.prioridad} {...pc} /></td>
                <td style={td}>{i.responsable || "—"}</td>
                <td style={td}><Chip T={T} texto={i.estado} {...ce} />{vencida(i) && <> <Chip T={T} texto="Vencida" color={T.bad} fondo={T.badSoft} /></>}</td>
                <td style={td}>{(i.contactos || []).length}</td>
                <td style={td}>{(i.cotizaciones || []).filter((c) => !c.reemplazada).length}</td>
                <td style={td}>{a.potencialMensual ? pesos(a.potencialMensual) : "—"}</td>
                <td style={td}>{fmtF(i.compromiso)}</td>
                <td style={td}>{fmtFH(i.ultimoAvance)}</td>
                <td style={td}>{i.proxima?.actividad ? `${i.proxima.actividad} · ${i.proxima.responsable || "—"} · ${fmtF(i.proxima.fecha)}` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ListaInvestigaciones({ T, sx, invs, abrir, P, onNueva }) {
  const [q, setQ] = useState(""); const [est, setEst] = useState("activas");
  const lista = invs.filter((i) => (est === "todas" || (est === "activas" ? !ESTADOS_CERRADOS.includes(i.estado) : ESTADOS_CERRADOS.includes(i.estado))) && (!q || `${i.folio} ${i.producto} ${i.responsable}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.folio.localeCompare(a.folio));
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Investigaciones</h1>{P.crear && <button className="actbtn" onClick={onNueva} style={{ ...sx.actbtn, background: T.brand }}>+ Nueva investigación</button>}</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <input className="sel" style={{ ...sx.sel, maxWidth: 320 }} placeholder="Buscar folio, producto o responsable" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sel" style={{ ...sx.sel, width: "auto" }} value={est} onChange={(e) => setEst(e.target.value)}><option value="activas">Activas</option><option value="cerradas">Cerradas / canceladas (historial)</option><option value="todas">Todas</option></select>
      </div>
      <TablaInv T={T} sx={sx} lista={lista} abrir={abrir} />
    </div>
  );
}

/* ---------- Expediente ---------- */
const PESTANAS = [["resumen", "Resumen"], ["actual", "Información actual"], ["prov", "Proveedores y contactos"], ["cot", "Cotizaciones"], ["comp", "Comparativo"], ["pruebas", "Pruebas"], ["aut", "Autorización"], ["impl", "Implementación"], ["bit", "Bitácora"]];

function Expediente({ T, sx, inv, invs, guardarInv, provs, setProvs, P, onVolver }) {
  const [tab, setTab] = useState("resumen");
  const [modal, setModal] = useState(null);
  const cambiarEstado = (nuevo) => {
    if (nuevo === inv.estado) return;
    if (ESTADOS_CERRADOS.includes(nuevo)) {
      const r = window.prompt("Para cerrar la investigación documenta el resultado:", inv.resultadoFinal || "");
      if (!r || !r.trim()) return window.alert("No se puede cerrar una investigación sin documentar su resultado.");
      return guardarInv({ ...inv, estado: nuevo, resultadoFinal: r.trim(), cerradaEn: ahoraISO() }, `Estado: ${inv.estado} → ${nuevo}`, r.trim(), { estadoAnterior: inv.estado, estadoNuevo: nuevo });
    }
    guardarInv({ ...inv, estado: nuevo, cerradaEn: null }, `Estado: ${inv.estado} → ${nuevo}`, "", { estadoAnterior: inv.estado, estadoNuevo: nuevo });
  };
  const bloquear = () => {
    if (inv.bloqueo) return guardarInv({ ...inv, bloqueo: null }, "Investigación desbloqueada", "");
    setModal({ tipo: "bloqueo" });
  };
  return (
    <div>
      <button onClick={onVolver} style={sx.back}>‹ Investigaciones</button>
      <div style={sx.h1row}>
        <h1 style={sx.h1}>{inv.folio} · {inv.producto}</h1>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Chip T={T} texto={inv.prioridad} {...colorPrioridad(T, inv.prioridad)} />
          {vencida(inv) && <Chip T={T} texto="Vencida" color={T.bad} fondo={T.badSoft} />}
          {inv.bloqueo && <Chip T={T} texto="Bloqueada" color={T.warn} fondo={T.warnSoft} />}
          <select className="sel" style={{ ...sx.sel, width: "auto", fontSize: 12.5, padding: "7px 10px" }} value={inv.estado} disabled={!P.editarInv && !P.supervisor} onChange={(e) => cambiarEstado(e.target.value)}>{ESTADOS.map((e) => <option key={e}>{e}</option>)}</select>
          {P.editarInv && <button className="actbtn" onClick={bloquear} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>{inv.bloqueo ? "Desbloquear" : "Marcar bloqueada"}</button>}
        </div>
      </div>
      {inv.bloqueo && <div style={{ ...sx.repCard, marginBottom: 12, borderColor: T.warn, fontSize: 12.5 }}>Bloqueada: <strong>{inv.bloqueo.motivo}</strong> · depende de <strong>{inv.bloqueo.dependeDe || "—"}</strong> · seguimiento {fmtF(inv.bloqueo.seguimiento)}</div>}
      <div className="noprint" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16, borderBottom: `1px solid ${T.line}`, paddingBottom: 10 }}>
        {PESTANAS.map(([k, t]) => <button key={k} onClick={() => setTab(k)} style={{ border: "none", background: tab === k ? T.brandSoft : "transparent", color: tab === k ? T.brand : T.muted, fontWeight: 700, fontSize: 12.5, padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" }}>{t}</button>)}
      </div>
      {tab === "resumen" && <TabResumen T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} setModal={setModal} setTab={setTab} />}
      {tab === "actual" && <TabActual T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} />}
      {tab === "prov" && <TabContactos T={T} sx={sx} inv={inv} guardarInv={guardarInv} provs={provs} setProvs={setProvs} P={P} />}
      {tab === "cot" && <TabCotizaciones T={T} sx={sx} inv={inv} guardarInv={guardarInv} provs={provs} P={P} />}
      {tab === "comp" && <TabComparativo T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} />}
      {tab === "pruebas" && <TabPruebas T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} />}
      {tab === "aut" && <TabAutorizacion T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} />}
      {tab === "impl" && <TabImplementacion T={T} sx={sx} inv={inv} guardarInv={guardarInv} P={P} invsTodas={invs} />}
      {tab === "bit" && <TabBitacora T={T} sx={sx} inv={inv} guardarInv={guardarInv} />}
      {modal?.tipo === "bloqueo" && (
        <Modal T={T} titulo="Marcar como bloqueada" onCerrar={() => setModal(null)} ancho={520}>
          <Formulario T={T} sx={sx} inicial={{ seguimiento: sumaDias(hoyISO(), 2) }} onCancelar={() => setModal(null)} onGuardar={(v) => { guardarInv({ ...inv, bloqueo: v }, "Investigación bloqueada", `${v.motivo} · depende de ${v.dependeDe}`); setModal(null); }}
            campos={[{ k: "motivo", label: "Motivo", req: true, ancho: true }, { k: "dependeDe", label: "Depende de", req: true, lista: "dp-usuarios" }, { k: "seguimiento", label: "Fecha de seguimiento", tipo: "date", req: true }]} />
        </Modal>
      )}
    </div>
  );
}

function pendientesCaptura(inv) {
  const out = [];
  const a = inv.actual || {};
  if (!inv.problema) out.push("Descripción del problema");
  if (!inv.compromiso) out.push("Fecha compromiso");
  if (!inv.proxima?.actividad) out.push("Próxima actividad");
  if (!a.proveedorActual && !(inv.motivos || []).includes("Producto nuevo")) out.push("Proveedor actual (Ana / Rubén)");
  if (!num(a.ultimoPrecio) && !num(a.costoTotalUnit) && !(inv.solActual?.conceptos || []).some((c) => num(c.costo))) out.push("Último precio / costo actual (Ana / Rubén)");
  if (!num(a.consumoMensual)) out.push("Consumo promedio mensual (Rubén)");
  if (!inv.espec?.descripcion) out.push("Especificaciones del producto (Ana)");
  if (!a.validadoPor) out.push("Validación de la información actual");
  return out;
}

function TabResumen({ T, sx, inv, guardarInv, P, setModal, setTab }) {
  const [edit, setEdit] = useState(false);
  const [prox, setProx] = useState(false);
  const a = ahorroConsolidado(inv), pend = pendientesCaptura(inv);
  const fila = (k, v) => <div style={{ display: "grid", gridTemplateColumns: "190px 1fr", gap: 10, padding: "6px 0", borderTop: `1px solid ${T.lineSoft}`, fontSize: 13 }}><span style={{ color: T.muted }}>{k}</span><span>{v || "—"}</span></div>;
  const hecho = (inv.bitacora || []).slice(-4).reverse();
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
        {[["Ahorro potencial mensual", pesos(a.potencialMensual)], ["Ahorro potencial anual", pesos(a.potencialAnual)], ["Ahorro aprobado (anual)", pesos(a.aprobadoAnual)], ["Ahorro real comprobado", pesos(a.real)]].map(([t, v]) => <div key={t} style={{ ...sx.repCard, padding: "12px 14px" }}><div style={{ fontSize: 10.5, color: T.muted, fontWeight: 700, textTransform: "uppercase" }}>{t}</div><strong style={{ fontSize: 20 }}>{v}</strong></div>)}
      </div>
      <div style={sx.repCard}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}><strong>Siguiente actividad</strong>{P.editarInv && <button className="actbtn" onClick={() => setProx(true)} style={{ ...sx.actbtn, fontSize: 11, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Actualizar</button>}</div>
        <div style={{ fontSize: 13 }}>{inv.proxima?.actividad ? <>{inv.proxima.actividad} · <strong>{inv.proxima.responsable || "sin responsable"}</strong> · {fmtF(inv.proxima.fecha)}</> : <span style={{ color: T.muted }}>Sin próxima actividad definida.</span>}</div>
      </div>
      <div style={sx.repCard}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}><strong>Información general</strong>{P.editarInv && <button className="actbtn" onClick={() => setEdit(true)} style={{ ...sx.actbtn, fontSize: 11, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Editar</button>}</div>
        {fila("Solicitante", inv.solicitante)}{fila("Responsable", inv.responsable)}{fila("Categoría", inv.categoria)}{fila("Área solicitante", inv.area)}
        {fila("Código CONTPAQi", inv.codigoContpaqi)}{fila("Motivos", (inv.motivos || []).join(", "))}{fila("Problema", inv.problema)}{fila("Objetivo", inv.objetivo)}
        {fila("Inicio / compromiso", `${fmtF(inv.inicio)} → ${fmtF(inv.compromiso)}`)}{fila("Creada", `${fmtFH(inv.creadoEn)} · ${inv.creadoPor}`)}{fila("Observaciones", inv.observaciones)}
        {fila("Archivos / evidencias", (inv.adjuntos || []).map((x) => x.nombre).join(", "))}
        {inv.resultadoFinal && fila("Resultado final", inv.resultadoFinal)}
      </div>
      <div style={sx.repCard}>
        <strong>Pendiente de captura</strong>
        {pend.length ? <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12.5, color: T.warn }}>{pend.map((p) => <li key={p}>{p}</li>)}</ul> : <div style={{ fontSize: 12.5, color: T.ok, marginTop: 6 }}>Información completa.</div>}
        <div style={{ fontSize: 11.5, color: T.muted, marginTop: 6 }}>No se inventa información: lo que falta queda identificado aquí.</div>
      </div>
      <div style={sx.repCard}>
        <strong>Qué se ha hecho</strong>
        {hecho.length ? hecho.map((b) => <div key={b.id} style={{ fontSize: 12.5, padding: "5px 0", borderTop: `1px solid ${T.lineSoft}` }}><span style={{ color: T.muted }}>{fmtFH(b.fecha)} · {b.usuario}</span> — {b.actividad}{b.comentario ? `: ${b.comentario}` : ""}</div>) : <div style={{ fontSize: 12.5, color: T.muted, marginTop: 6 }}>Sin actividad.</div>}
        <button className="actbtn" onClick={() => setTab("bit")} style={{ ...sx.actbtn, fontSize: 11, marginTop: 8, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Ver bitácora completa</button>
      </div>
      {edit && (
        <Modal T={T} titulo="Editar información general" onCerrar={() => setEdit(false)}>
          <Formulario T={T} sx={sx} inicial={{ ...inv, motivosTxt: (inv.motivos || []).join("; ") }} onCancelar={() => setEdit(false)}
            onGuardar={(v) => { const { motivosTxt, ...r } = v; guardarInv({ ...inv, ...r, motivos: motivosTxt ? motivosTxt.split(";").map((x) => x.trim()).filter(Boolean) : [] }, "Información general actualizada", ""); setEdit(false); }}
            campos={[{ k: "producto", label: "Producto", req: true }, { k: "codigoContpaqi", label: "Código CONTPAQi" }, { k: "categoria", label: "Categoría", tipo: "select", opciones: TIPOS_PRODUCTO }, { k: "area", label: "Área solicitante" }, { k: "prioridad", label: "Prioridad", tipo: "select", opciones: PRIORIDADES, req: true }, { k: "responsable", label: "Responsable", lista: "dp-usuarios" }, { k: "inicio", label: "Fecha de inicio", tipo: "date" }, { k: "compromiso", label: "Fecha compromiso", tipo: "date" }, { k: "motivosTxt", label: `Motivos (separa con ;) — ${MOTIVOS.slice(0, 4).join(", ")}…`, ancho: true }, { k: "problema", label: "Descripción del problema", tipo: "area", ancho: true }, { k: "objetivo", label: "Objetivo", tipo: "area", ancho: true }, { k: "observaciones", label: "Observaciones", tipo: "area", ancho: true }]} />
        </Modal>
      )}
      {prox && (
        <Modal T={T} titulo="Siguiente actividad" onCerrar={() => setProx(false)} ancho={520}>
          <Formulario T={T} sx={sx} inicial={inv.proxima || {}} onCancelar={() => setProx(false)} onGuardar={(v) => { guardarInv({ ...inv, proxima: v }, "Próxima actividad definida", `${v.actividad} · ${v.responsable} · ${fmtF(v.fecha)}`); setProx(false); }}
            campos={[{ k: "actividad", label: "Actividad", req: true, ancho: true }, { k: "responsable", label: "Responsable", req: true, lista: "dp-usuarios" }, { k: "fecha", label: "Fecha", tipo: "date", req: true }]} />
        </Modal>
      )}
    </div>
  );
}

function TabActual({ T, sx, inv, guardarInv, P }) {
  const [modal, setModal] = useState(null); // "espec" | "actual" | "compra"
  const a = inv.actual || {}, e = inv.espec || {};
  const puede = P.situacion;
  const fila = (k, v) => <div style={{ display: "grid", gridTemplateColumns: "210px 1fr", gap: 10, padding: "5px 0", borderTop: `1px solid ${T.lineSoft}`, fontSize: 13 }}><span style={{ color: T.muted }}>{k}</span><span>{v || <span style={{ color: T.warn }}>Pendiente de captura</span>}</span></div>;
  const camposEsp = [
    { k: "descripcion", label: "Descripción técnica", tipo: "area", ancho: true }, { k: "unidad", label: "Unidad de medida" }, { k: "presentacion", label: "Presentación" }, { k: "contenido", label: "Contenido por presentación" },
    { k: "material", label: "Material o composición" }, { k: "dimensiones", label: "Dimensiones" }, { k: "capacidad", label: "Capacidad o peso" }, { k: "calidad", label: "Calidad requerida" }, { k: "uso", label: "Uso dentro de la empresa" },
    { k: "indispensables", label: "Características indispensables", tipo: "area", ancho: true }, { k: "flexibles", label: "Características flexibles", tipo: "area", ancho: true }, { k: "acepta", label: "Acepta sustitutos", tipo: "select", opciones: ["Sí", "No"] },
    { k: "cantidad", label: "Cantidad requerida" }, { k: "frecuencia", label: "Frecuencia requerida" }, { k: "validador", label: "Responsable de validación", lista: "dp-usuarios" }, { k: "fotos", label: "Fotografías / fichas técnicas (enlaces o descripción)", ancho: true },
  ];
  const camposAct = [
    { k: "proveedorActual", label: "Proveedor actual" }, { k: "fechaUltima", label: "Fecha de última compra", tipo: "date" }, { k: "ultimoPrecio", label: "Último precio de compra", tipo: "number" }, { k: "precioPromedio", label: "Precio promedio histórico", tipo: "number" },
    { k: "unidadNorm", label: "Unidad de medida normalizada" }, { k: "cantidadMensual", label: "Cantidad promedio comprada al mes", tipo: "number" }, { k: "consumoMensual", label: "Consumo promedio mensual (unidad comparable)", tipo: "number" }, { k: "frecuenciaCompra", label: "Frecuencia de compra" },
    { k: "compraMinima", label: "Compra mínima" }, { k: "envioUnit", label: "Costo de envío por unidad", tipo: "number" }, { k: "otrosUnit", label: "Otros costos por unidad", tipo: "number" }, { k: "costoTotalUnit", label: "Costo total unitario actual (si se deja vacío se calcula)", tipo: "number" },
    { k: "condPago", label: "Condiciones de pago" }, { k: "diasCredito", label: "Días de crédito", tipo: "number" }, { k: "tiempoEntrega", label: "Tiempo de entrega" }, { k: "disponibilidad", label: "Disponibilidad actual" },
    { k: "mesesAnual", label: "Meses para proyección anual (12; menos si es estacional)", tipo: "number" }, { k: "periodo", label: "Periodo histórico utilizado" }, { k: "fuente", label: "Fuente de información" }, { k: "evidencia", label: "Evidencia documental (enlace o descripción)", ancho: true },
    { k: "problemas", label: "Problemas identificados", tipo: "area", ancho: true },
  ];
  const importeMensual = num(a.cantidadMensual) * num(a.ultimoPrecio);
  const compras = inv.historialCompras || [];
  const validar = () => guardarInv({ ...inv, actual: { ...a, validadoPor: P.u, fechaValidacion: hoyISO() } }, "Información actual validada", "");
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={sx.repCard}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, flexWrap: "wrap", gap: 8 }}><strong>Situación actual de compra</strong>
          <span style={{ display: "flex", gap: 8 }}>{puede && <button className="actbtn" onClick={() => setModal("actual")} style={{ ...sx.actbtn, fontSize: 11, background: T.brand }}>Capturar / editar</button>}{(P.validarAhorro || P.situacion) && <button className="actbtn" onClick={validar} style={{ ...sx.actbtn, fontSize: 11, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Validar información</button>}</span></div>
        {fila("Proveedor actual", a.proveedorActual)}{fila("Última compra", a.fechaUltima && `${fmtF(a.fechaUltima)} · ${pesos(num(a.ultimoPrecio))}`)}{fila("Precio promedio histórico", a.precioPromedio && pesos(num(a.precioPromedio)))}
        {fila("Consumo promedio mensual", a.consumoMensual && `${a.consumoMensual} ${a.unidadNorm || ""}`)}{fila("Importe mensual de compra", importeMensual ? pesos(importeMensual) : "")}
        {fila("Costo total unitario actual", costoActual(inv) ? pesos(costoActual(inv)) : "")}{fila("Condiciones de pago", a.condPago && `${a.condPago}${a.diasCredito ? ` · ${a.diasCredito} días` : ""}`)}
        {fila("Entrega / disponibilidad", [a.tiempoEntrega, a.disponibilidad].filter(Boolean).join(" · "))}{fila("Problemas identificados", a.problemas)}{fila("Periodo / fuente", [a.periodo, a.fuente].filter(Boolean).join(" · "))}{fila("Evidencia", a.evidencia)}
        {fila("Validación", a.validadoPor && `${a.validadoPor} · ${fmtF(a.fechaValidacion)}`)}
      </div>
      <div style={sx.repCard}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}><strong>Especificaciones del producto</strong>{puede && <button className="actbtn" onClick={() => setModal("espec")} style={{ ...sx.actbtn, fontSize: 11, background: T.brand }}>Capturar / editar</button>}</div>
        {([["descripcion", "Descripción técnica"], ["unidad", "Unidad"], ["presentacion", "Presentación"], ["contenido", "Contenido"], ["material", "Material / composición"], ["dimensiones", "Dimensiones"], ["capacidad", "Capacidad o peso"], ["calidad", "Calidad requerida"], ["uso", "Uso"], ["indispensables", "Indispensables"], ["flexibles", "Flexibles"], ["acepta", "Acepta sustitutos"], ["cantidad", "Cantidad requerida"], ["frecuencia", "Frecuencia"], ["validador", "Responsable de validación"], ["fotos", "Fotos / fichas"]]).map(([k, t]) => <div key={k}>{fila(t, e[k])}</div>)}
        <div style={{ fontSize: 11.5, color: T.muted, marginTop: 6 }}>Llena solo lo que aplique al tipo de producto ({inv.categoria || "sin categoría"}); lo no aplicable puede quedar vacío.</div>
      </div>
      <div style={sx.repCard}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}><strong>Historial de compras</strong>{puede && <button className="actbtn" onClick={() => setModal({ compra: {} })} style={{ ...sx.actbtn, fontSize: 11, background: T.brand }}>+ Agregar compra</button>}</div>
        <TablaRegistros T={T} sx={sx} vacio="Sin compras registradas." puedeEditar={puede} filas={compras} onEditar={(f) => setModal({ compra: f })}
          columnas={[{ t: "Fecha", v: (f) => fmtF(f.fecha) }, { t: "Proveedor", v: (f) => f.proveedor }, { t: "Folio de compra", v: (f) => f.folio }, { t: "Cantidad", v: (f) => `${f.cantidad} ${f.unidad || ""}` }, { t: "Precio unit.", v: (f) => pesos(num(f.precio)) }, { t: "Importe", v: (f) => pesos(num(f.cantidad) * num(f.precio)) }]} />
        <div style={{ fontSize: 11.5, color: T.muted, marginTop: 6 }}>Importación desde Excel / CONTPAQi: pendiente de definir el formato del archivo; por ahora se captura aquí.</div>
      </div>
      {modal === "espec" && <Modal T={T} titulo="Especificaciones del producto" onCerrar={() => setModal(null)}><Formulario T={T} sx={sx} inicial={e} campos={camposEsp} onCancelar={() => setModal(null)} onGuardar={(v) => { guardarInv({ ...inv, espec: v }, "Especificaciones actualizadas", ""); setModal(null); }} /></Modal>}
      {modal === "actual" && <Modal T={T} titulo="Situación actual de compra" onCerrar={() => setModal(null)}><Formulario T={T} sx={sx} inicial={a} campos={camposAct} onCancelar={() => setModal(null)} onGuardar={(v) => { guardarInv({ ...inv, actual: { ...v, validadoPor: null, fechaValidacion: null } }, "Situación actual actualizada", "Requiere nueva validación"); setModal(null); }} /></Modal>}
      {modal?.compra && (
        <Modal T={T} titulo="Compra histórica" onCerrar={() => setModal(null)} ancho={620}>
          <Formulario T={T} sx={sx} inicial={modal.compra} onCancelar={() => setModal(null)}
            campos={[{ k: "fecha", label: "Fecha", tipo: "date", req: true }, { k: "proveedor", label: "Proveedor", req: true }, { k: "folio", label: "Folio de compra" }, { k: "cantidad", label: "Cantidad", tipo: "number", req: true }, { k: "unidad", label: "Unidad" }, { k: "precio", label: "Precio unitario", tipo: "number", req: true }]}
            onGuardar={(v) => { const id = v.id || nuevoId("h"); const nueva = { ...v, id }; guardarInv({ ...inv, historialCompras: compras.some((x) => x.id === id) ? compras.map((x) => (x.id === id ? nueva : x)) : [...compras, nueva] }, "Compra histórica registrada", `${v.proveedor} · ${v.cantidad} × ${v.precio}`); setModal(null); }} />
        </Modal>
      )}
    </div>
  );
}

function TabContactos({ T, sx, inv, guardarInv, provs, setProvs, P }) {
  const [modal, setModal] = useState(null);
  const lista = inv.contactos || [];
  const puede = P.editarInv || P.implementar;
  const guardar = (v) => {
    let provId = v.provId;
    if (!provId && v.provNombre) { // proveedor nuevo → entra al directorio sin duplicar por nombre
      const ya = provs.find((p) => p.nombre.trim().toLowerCase() === v.provNombre.trim().toLowerCase());
      if (ya) provId = ya.id; else { provId = nuevoId("p"); setProvs((prev) => [...prev, { id: provId, nombre: v.provNombre.trim(), estado: "Prospecto", categorias: inv.categoria || "", registradoPor: P.u, registradoEn: ahoraISO() }]); }
    }
    const id = v.id || nuevoId("ct");
    const c = { ...v, id, provId };
    guardarInv({ ...inv, contactos: lista.some((x) => x.id === id) ? lista.map((x) => (x.id === id ? c : x)) : [...lista, c] }, "Contacto con proveedor", `${v.provNombre || ""} · ${v.estado}`);
    setModal(null);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Proveedores contactados ({lista.length})</strong>{puede && <button className="actbtn" onClick={() => setModal({})} style={{ ...sx.actbtn, background: T.brand }}>+ Registrar contacto</button>}</div>
      <TablaRegistros T={T} sx={sx} vacio="Aún no se ha contactado a ningún proveedor." puedeEditar={puede} filas={lista} onEditar={setModal}
        columnas={[{ t: "Proveedor", v: (f) => f.provNombre }, { t: "Fecha", v: (f) => fmtF(f.fecha) }, { t: "Medio", v: (f) => f.medio }, { t: "Persona", v: (f) => f.persona }, { t: "Estado", v: (f) => <Chip T={T} texto={f.estado} /> }, { t: "Respuesta", v: (f) => f.respuesta }, { t: "Próxima acción", v: (f) => (f.proximaAccion ? `${f.proximaAccion} · ${fmtF(f.seguimiento)}` : "—") }, { t: "Descarte", v: (f) => f.motivoDescarte }]} />
      {modal && (
        <Modal T={T} titulo="Contacto con proveedor" onCerrar={() => setModal(null)}>
          <datalist id="dp-provs">{provs.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
          <Formulario T={T} sx={sx} inicial={{ fecha: hoyISO(), estado: "Contactado", responsable: P.u, ...modal }} onCancelar={() => setModal(null)} onGuardar={guardar}
            validar={(v) => (["Descartado", "No cumple especificaciones", "Sin disponibilidad"].includes(v.estado) && !v.motivoDescarte ? "Indica el motivo de descarte" : "")}
            campos={[{ k: "provNombre", label: "Proveedor (elige del directorio o escribe uno nuevo)", req: true, lista: "dp-provs" }, { k: "fecha", label: "Fecha de contacto", tipo: "date", req: true }, { k: "medio", label: "Medio de contacto", tipo: "select", opciones: ["Teléfono", "WhatsApp", "Correo", "Visita", "Página web", "Otro"] }, { k: "persona", label: "Persona contactada" }, { k: "responsable", label: "Responsable interno", lista: "dp-usuarios" }, { k: "estado", label: "Estado del contacto", tipo: "select", opciones: ESTADOS_CONTACTO, req: true }, { k: "solicitado", label: "Información solicitada", tipo: "area", ancho: true }, { k: "respuesta", label: "Respuesta obtenida", tipo: "area", ancho: true }, { k: "proximaAccion", label: "Próxima acción" }, { k: "seguimiento", label: "Fecha de seguimiento", tipo: "date" }, { k: "evidencia", label: "Evidencia (enlace o descripción)" }, { k: "motivoDescarte", label: "Motivo de descarte" }]} />
        </Modal>
      )}
    </div>
  );
}

function TabCotizaciones({ T, sx, inv, guardarInv, provs, P }) {
  const [modal, setModal] = useState(null);
  const cots = inv.cotizaciones || [];
  const puede = P.editarInv;
  const campos = [
    { k: "proveedor", label: "Proveedor", req: true, lista: "dp-provs2" }, { k: "producto", label: "Producto ofrecido" }, { k: "marca", label: "Marca" }, { k: "presentacion", label: "Presentación" },
    { k: "contenido", label: "Contenido por presentación (en la unidad comparable)", tipo: "number", req: true }, { k: "unidad", label: "Unidad comparable (kg, pieza…)", req: true }, { k: "moneda", label: "Moneda", tipo: "select", opciones: ["MXN", "USD"] }, { k: "tipoCambio", label: "Tipo de cambio", tipo: "number" },
    { k: "precioPres", label: "Precio por presentación (sin impuestos, en MXN)", tipo: "number", req: true }, { k: "ivaPct", label: "Impuesto (%) — solo informativo", tipo: "number" }, { k: "descuentoPct", label: "Descuento (%)", tipo: "number" }, { k: "minimo", label: "Cantidad mínima de compra (unidades comparables)", tipo: "number" },
    { k: "escalonados", label: "Precios escalonados por volumen" }, { k: "envio", label: "Costo de envío total", tipo: "number" }, { k: "otros", label: "Otros costos totales", tipo: "number" }, { k: "cantidad", label: "Cantidad cotizada (unidades comparables)", tipo: "number", req: true },
    { k: "disponibilidad", label: "Disponibilidad" }, { k: "entrega", label: "Tiempo de entrega" }, { k: "condPago", label: "Condiciones de pago" }, { k: "diasCredito", label: "Días de crédito", tipo: "number" }, { k: "anticipo", label: "Anticipo requerido" }, { k: "muestras", label: "Muestras disponibles", tipo: "select", opciones: ["Sí", "No"] },
    { k: "capacidad", label: "Capacidad de suministro" }, { k: "fecha", label: "Fecha de cotización", tipo: "date", req: true }, { k: "vence", label: "Fecha de vencimiento", tipo: "date" }, { k: "evidencia", label: "Evidencia (enlace o descripción)" }, { k: "obs", label: "Observaciones", tipo: "area", ancho: true },
  ];
  const guardar = (v, nuevaVersion) => {
    let lista;
    if (v.id && !nuevaVersion) lista = cots.map((x) => (x.id === v.id ? v : x));
    else if (v.id && nuevaVersion) lista = [...cots.map((x) => (x.id === v.id ? { ...x, reemplazada: true } : x)), { ...v, id: nuevoId("c"), version: (v.version || 1) + 1, reemplazada: false }];
    else lista = [...cots, { ...v, id: nuevoId("c"), version: 1 }];
    guardarInv({ ...inv, cotizaciones: lista }, nuevaVersion ? "Nueva versión de cotización" : "Cotización registrada", `${v.proveedor}: ${pesos(num(v.precioPres))} por presentación`);
    setModal(null);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Cotizaciones ({cots.filter((c) => !c.reemplazada).length} vigentes)</strong>{puede && <button className="actbtn" onClick={() => setModal({ fecha: hoyISO(), moneda: "MXN" })} style={{ ...sx.actbtn, background: T.brand }}>+ Registrar cotización</button>}</div>
      <TablaRegistros T={T} sx={sx} vacio="Aún no hay cotizaciones." puedeEditar={puede} filas={cots} onEditar={setModal}
        columnas={[{ t: "Proveedor", v: (f) => <>{f.proveedor}{f.version > 1 ? ` (v${f.version})` : ""}{f.reemplazada && <> <Chip T={T} texto="Reemplazada" /></>}</> }, { t: "Presentación", v: (f) => `${f.presentacion || ""} ${f.contenido ? `· ${f.contenido} ${f.unidad || ""}` : ""}` }, { t: "Precio pres.", v: (f) => pesos(num(f.precioPres)) }, { t: "Costo total / unidad", v: (f) => <strong>{pesos(costoCotizacion(f).total)}</strong> }, { t: "Mínimo", v: (f) => f.minimo || "—" }, { t: "Crédito", v: (f) => (f.diasCredito ? `${f.diasCredito} d` : "—") }, { t: "Vence", v: (f) => fmtF(f.vence) }]}
        extra={(f) => puede && !f.reemplazada && <button className="actbtn" onClick={() => setModal({ ...f, __version: true })} style={{ ...sx.actbtn, fontSize: 11, padding: "4px 10px", background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Nueva versión</button>} />
      <div style={{ fontSize: 11.5, color: T.muted, marginTop: 8 }}>El costo por unidad convierte cada presentación a la misma unidad comparable (por ejemplo kg): precio ÷ contenido, menos descuento, más envío y otros costos prorrateados. Los impuestos se muestran aparte; todas las comparaciones usan base sin impuestos.</div>
      {modal && (
        <Modal T={T} titulo={modal.__version ? "Nueva versión de cotización" : modal.id ? "Editar cotización" : "Registrar cotización"} onCerrar={() => setModal(null)}>
          <datalist id="dp-provs2">{provs.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
          <Formulario T={T} sx={sx} inicial={modal} campos={campos} onCancelar={() => setModal(null)} onGuardar={(v) => { const { __version, ...r } = v; guardar(r, !!__version); }} />
        </Modal>
      )}
    </div>
  );
}

function TabComparativo({ T, sx, inv, guardarInv, P }) {
  const [modal, setModal] = useState(null);
  const alts = alternativasDe(inv);
  const act = costoActual(inv);
  const puede = P.editarInv;
  const mejor = (fn, menor = true) => { const v = alts.map(fn).filter((x) => x != null && x !== "" && Number.isFinite(Number(x))); return v.length ? (menor ? Math.min(...v) : Math.max(...v)) : null; };
  const mCosto = mejor((a) => a.costo), mAhorro = mejor((a) => a.ahorro.mensual, false);
  const resPrueba = (a) => { const pr = (inv.pruebas || []).filter((p) => p.proveedor && a.c && p.proveedor === a.c.proveedor).slice(-1)[0]; return pr?.resultado || "—"; };
  const th = { padding: "8px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: T.muted, textTransform: "uppercase", background: T.paper, borderBottom: `1px solid ${T.line}`, whiteSpace: "nowrap" };
  const td = { padding: "9px 10px", fontSize: 12.5, borderTop: `1px solid ${T.lineSoft}`, whiteSpace: "nowrap" };
  const guardarSol = (esActual, s) => {
    if (esActual) guardarInv({ ...inv, solActual: s }, "Solución actual actualizada", `Costo ${pesos(costoSolucion(s))}`);
    else { const lista = inv.alternativas || []; guardarInv({ ...inv, alternativas: lista.some((x) => x.id === s.id) ? lista.map((x) => (x.id === s.id ? s : x)) : [...lista, s] }, "Solución alternativa actualizada", `${s.nombre}: ${pesos(costoSolucion(s))}`); }
    setModal(null);
  };
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={sx.repCard}>
        <strong>Costo actual de referencia:</strong> {act ? pesos(act) : <span style={{ color: T.warn }}>pendiente (capturar en "Información actual" o armar la solución actual abajo)</span>} · consumo mensual {num(inv.actual?.consumoMensual) || "pendiente"}
      </div>
      {alts.length === 0 ? <div style={sx.empty}>Registra cotizaciones o soluciones alternativas para generar el comparativo.</div> : (
        <div style={{ overflowX: "auto", border: `1px solid ${T.line}`, borderRadius: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["Alternativa", "Tipo", "Precio unit.", "Envío unit.", "Otros unit.", "Costo total unit.", "Compra mínima", "Inversión inicial", "Días crédito", "Entrega", "Disponibilidad", "Calidad", "Pruebas", "Ahorro unit.", "% ahorro", "Ahorro mensual", "Ahorro anual", "Recuperación"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              <tr style={{ background: T.paper }}><td style={{ ...td, fontWeight: 700 }}>Actual</td><td style={td}>—</td><td style={td}>{pesos(num(inv.actual?.ultimoPrecio))}</td><td style={td}>{pesos(num(inv.actual?.envioUnit))}</td><td style={td}>{pesos(num(inv.actual?.otrosUnit))}</td><td style={{ ...td, fontWeight: 700 }}>{act ? pesos(act) : "—"}</td><td style={td}>{inv.actual?.compraMinima || "—"}</td><td style={td}>—</td><td style={td}>{inv.actual?.diasCredito || "—"}</td><td style={td}>{inv.actual?.tiempoEntrega || "—"}</td><td style={td}>{inv.actual?.disponibilidad || "—"}</td><td style={td}>{inv.espec?.calidad || "—"}</td><td style={td}>—</td><td style={td}>—</td><td style={td}>—</td><td style={td}>—</td><td style={td}>—</td><td style={td}>—</td></tr>
              {alts.map((a) => {
                const verde = { color: T.ok, fontWeight: 700 };
                return (
                  <tr key={a.key}>
                    <td style={{ ...td, fontWeight: 700 }}>{a.nombre}</td><td style={td}>{a.tipo}</td>
                    <td style={td}>{a.k ? pesos(a.k.precioUnit) : "—"}</td><td style={td}>{a.k ? pesos(a.k.envioUnit) : "—"}</td><td style={td}>{a.k ? pesos(a.k.otrosUnit) : "—"}</td>
                    <td style={{ ...td, ...(a.costo === mCosto ? verde : {}) }}>{pesos(a.costo)}</td>
                    <td style={td}>{a.c?.minimo || "—"}</td><td style={td}>{a.inversion ? pesos(a.inversion) : "—"}</td>
                    <td style={td}>{a.c?.diasCredito || "—"}</td><td style={td}>{a.c?.entrega || "—"}</td><td style={td}>{a.c?.disponibilidad || "—"}</td><td style={td}>{a.c?.calidad || "—"}</td><td style={td}>{a.c ? resPrueba(a) : "—"}</td>
                    <td style={{ ...td, color: a.ahorro.unit < 0 ? T.bad : undefined }}>{a.ahorro.unit == null ? "—" : pesos(a.ahorro.unit)}</td><td style={td}>{pct(a.ahorro.pct)}</td>
                    <td style={{ ...td, ...(a.ahorro.mensual != null && a.ahorro.mensual === mAhorro ? verde : {}), color: a.ahorro.mensual < 0 ? T.bad : undefined }}>{a.ahorro.mensual == null ? "—" : pesos(a.ahorro.mensual)}</td>
                    <td style={td}>{a.ahorro.anual == null ? "—" : pesos(a.ahorro.anual)}</td><td style={td}>{a.ahorro.payback ? `${a.ahorro.payback.toFixed(1)} meses` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ fontSize: 11.5, color: T.muted }}>En verde, la mejor condición de cada variable (menor costo, mayor ahorro). Ahorro unitario = costo actual − costo propuesto; mensual = unitario × consumo mensual; anual = mensual × {num(inv.actual?.mesesAnual) || 12} meses.</div>
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}><strong>Comparación de soluciones (varios conceptos de costo)</strong>
          {puede && <span style={{ display: "flex", gap: 8 }}><button className="actbtn" onClick={() => setModal({ esActual: true, s: inv.solActual || { nombre: "Solución actual", conceptos: [], mermaPct: 0 } })} style={{ ...sx.actbtn, fontSize: 11, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Editar solución actual</button><button className="actbtn" onClick={() => setModal({ esActual: false, s: { id: nuevoId("s"), nombre: "", conceptos: [], mermaPct: 0, inversion: 0 } })} style={{ ...sx.actbtn, fontSize: 11, background: T.brand }}>+ Solución alternativa</button></span>}</div>
        {[{ s: inv.solActual, esActual: true }, ...(inv.alternativas || []).map((s) => ({ s, esActual: false }))].filter((x) => x.s).map(({ s, esActual }, k) => (
          <div key={s.id || k} style={{ ...sx.repCard, marginBottom: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><strong>{esActual ? "Actual: " : ""}{s.nombre}</strong><span><strong>{pesos(costoSolucion(s))}</strong> por unidad final{puede && <button className="actbtn" onClick={() => setModal({ esActual, s })} style={{ ...sx.actbtn, fontSize: 11, marginLeft: 8, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Editar</button>}</span></div>
            {(s.conceptos || []).map((c) => <div key={c.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, padding: "3px 0", borderTop: `1px solid ${T.lineSoft}` }}><span>{c.concepto} {num(c.cantidad) !== 1 ? `(× ${c.cantidad})` : ""}</span><span style={{ color: num(c.costo) ? T.ink : T.warn }}>{num(c.costo) ? pesos(num(c.cantidad || 1) * num(c.costo)) : "pendiente"}</span></div>)}
            {num(s.mermaPct) > 0 && <div style={{ fontSize: 12, color: T.muted }}>Merma/rendimiento: {s.mermaPct}% (el costo se divide entre {(1 - num(s.mermaPct) / 100).toFixed(2)}).</div>}
            {!esActual && num(s.inversion) > 0 && <div style={{ fontSize: 12, color: T.muted }}>Inversión inicial {pesos(num(s.inversion))}{(() => { const al = alts.find((a) => a.key === `s:${s.id}`); return al?.ahorro.payback ? ` · recuperación estimada ${al.ahorro.payback.toFixed(1)} meses` : ""; })()}</div>}
          </div>
        ))}
      </div>
      {modal && <SolucionEditor T={T} sx={sx} modal={modal} onCerrar={() => setModal(null)} onGuardar={(s) => guardarSol(modal.esActual, s)} />}
    </div>
  );
}

function SolucionEditor({ T, sx, modal, onCerrar, onGuardar }) {
  const [s, setS] = useState(modal.s);
  const setC = (id, k, v) => setS((p) => ({ ...p, conceptos: p.conceptos.map((c) => (c.id === id ? { ...c, [k]: v } : c)) }));
  return (
    <Modal T={T} titulo={modal.esActual ? "Solución actual" : "Solución alternativa"} onCerrar={onCerrar}>
      <label style={{ display: "block", marginBottom: 10 }}><div style={{ fontSize: 11.5, color: T.muted, fontWeight: 600, marginBottom: 4 }}>Nombre</div><input className="sel" style={sx.sel} value={s.nombre || ""} onChange={(e) => setS({ ...s, nombre: e.target.value })} /></label>
      <div style={{ fontSize: 11.5, color: T.muted, fontWeight: 700, marginBottom: 6 }}>CONCEPTOS DE COSTO (por unidad final)</div>
      {s.conceptos.map((c) => (
        <div key={c.id} style={{ display: "grid", gridTemplateColumns: "2fr 90px 120px 32px", gap: 8, marginBottom: 6 }}>
          <input className="sel" style={sx.sel} placeholder="Concepto" value={c.concepto || ""} onChange={(e) => setC(c.id, "concepto", e.target.value)} />
          <input className="sel" style={sx.sel} placeholder="Cant." type="number" step="any" value={c.cantidad ?? ""} onChange={(e) => setC(c.id, "cantidad", e.target.value)} />
          <input className="sel" style={sx.sel} placeholder="Costo unit." type="number" step="any" value={c.costo ?? ""} onChange={(e) => setC(c.id, "costo", e.target.value)} />
          <button onClick={() => setS({ ...s, conceptos: s.conceptos.filter((x) => x.id !== c.id) })} style={{ border: "none", background: "none", color: T.bad, cursor: "pointer", fontSize: 18 }}>×</button>
        </div>
      ))}
      <button className="actbtn" onClick={() => setS({ ...s, conceptos: [...s.conceptos, { id: nuevoId("k"), concepto: "", cantidad: 1, costo: "" }] })} style={{ ...sx.actbtn, fontSize: 11, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>+ Agregar concepto</button>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
        <label><div style={{ fontSize: 11.5, color: T.muted, fontWeight: 600, marginBottom: 4 }}>Merma / pérdida (%)</div><input className="sel" style={sx.sel} type="number" step="any" value={s.mermaPct ?? ""} onChange={(e) => setS({ ...s, mermaPct: e.target.value })} /></label>
        {!modal.esActual && <label><div style={{ fontSize: 11.5, color: T.muted, fontWeight: 600, marginBottom: 4 }}>Inversión inicial</div><input className="sel" style={sx.sel} type="number" step="any" value={s.inversion ?? ""} onChange={(e) => setS({ ...s, inversion: e.target.value })} /></label>}
      </div>
      <div style={{ marginTop: 12, fontSize: 14 }}>Costo por unidad final utilizable: <strong>{pesos(costoSolucion(s))}</strong></div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button className="actbtn" onClick={onCerrar} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Cancelar</button>
        <button className="actbtn" onClick={() => onGuardar(s)} style={{ ...sx.actbtn, background: T.brand }}>Guardar</button>
      </div>
    </Modal>
  );
}

function TabPruebas({ T, sx, inv, guardarInv, P }) {
  const [modal, setModal] = useState(null);
  const lista = inv.pruebas || [];
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Muestras y pruebas ({lista.length})</strong>{P.pruebas && <button className="actbtn" onClick={() => setModal({ resultado: "Pendiente", fechaSolicitud: hoyISO() })} style={{ ...sx.actbtn, background: T.brand }}>+ Solicitar muestra / prueba</button>}</div>
      <TablaRegistros T={T} sx={sx} vacio="Sin pruebas registradas." puedeEditar={P.pruebas} filas={lista} onEditar={setModal}
        columnas={[{ t: "Proveedor", v: (f) => f.proveedor }, { t: "Producto", v: (f) => f.producto }, { t: "Solicitud", v: (f) => fmtF(f.fechaSolicitud) }, { t: "Recepción", v: (f) => fmtF(f.fechaRecepcion) }, { t: "Costo muestra", v: (f) => (f.costoMuestra ? pesos(num(f.costoMuestra)) : "—") }, { t: "Evalúa", v: (f) => `${f.responsable || "—"}${f.area ? ` · ${f.area}` : ""}` }, { t: "Resultado", v: (f) => <Chip T={T} texto={f.resultado || "Pendiente"} color={["Aprobado", "Aprobado con condiciones"].includes(f.resultado) ? T.ok : f.resultado === "Rechazado" ? T.bad : undefined} /> }, { t: "Validó", v: (f) => (f.validadoPor ? `${f.validadoPor} · ${fmtF(f.fechaValidacion)}` : "—") }]} />
      {modal && (
        <Modal T={T} titulo="Muestra / prueba" onCerrar={() => setModal(null)}>
          <datalist id="dp-res"><option value="" /></datalist>
          <Formulario T={T} sx={sx} inicial={{ producto: inv.producto, ...modal }} onCancelar={() => setModal(null)}
            validar={(v) => (v.resultado === "No requiere prueba" && !v.observaciones ? "Justifica por qué no requiere prueba (en observaciones)" : "")}
            onGuardar={(v) => { const id = v.id || nuevoId("pr"); const r = { ...v, id, ...(["Aprobado", "Aprobado con condiciones", "Rechazado"].includes(v.resultado) && !v.validadoPor ? { validadoPor: P.u, fechaValidacion: hoyISO() } : {}) }; guardarInv({ ...inv, pruebas: lista.some((x) => x.id === id) ? lista.map((x) => (x.id === id ? r : x)) : [...lista, r] }, "Prueba registrada", `${v.proveedor || ""}: ${v.resultado}`); setModal(null); }}
            campos={[{ k: "proveedor", label: "Proveedor" }, { k: "producto", label: "Producto" }, { k: "fechaSolicitud", label: "Fecha de solicitud", tipo: "date" }, { k: "fechaRecepcion", label: "Fecha de recepción", tipo: "date" }, { k: "costoMuestra", label: "Costo de muestra", tipo: "number" }, { k: "responsable", label: "Responsable de evaluación", lista: "dp-usuarios" }, { k: "area", label: "Área evaluadora" }, { k: "resultado", label: "Resultado", tipo: "select", opciones: RESULTADOS_PRUEBA, req: true }, { k: "criterios", label: "Criterios evaluados", tipo: "area", ancho: true }, { k: "observaciones", label: "Observaciones", tipo: "area", ancho: true }, { k: "evidencia", label: "Fotografías / evidencias (enlace o descripción)", ancho: true }]} />
        </Modal>
      )}
    </div>
  );
}

/* ---------- Propuestas y autorización ---------- */
function TabAutorizacion({ T, sx, inv, guardarInv, P }) {
  const [modal, setModal] = useState(null);
  const [accion, setAccion] = useState(null);
  const props = inv.propuestas || [];
  const alts = alternativasDe(inv);
  const nCot = (inv.cotizaciones || []).filter((c) => !c.reemplazada).length;
  const crear = (v) => {
    const alt = alts.find((a) => a.key === v.alternativa);
    const menor = [...alts].sort((a, b) => a.costo - b.costo)[0];
    const resumen = { problema: inv.problema, actual: costoActual(inv), consumo: num(inv.actual?.consumoMensual), alternativas: alts.map((a) => ({ nombre: a.nombre, costo: a.costo, ahorroMensual: a.ahorro.mensual })), pruebas: (inv.pruebas || []).map((p) => `${p.proveedor || ""}: ${p.resultado}`), ahorro: alt?.ahorro, inversion: alt?.inversion || 0 };
    const id = nuevoId("pp");
    const version = props.filter((p) => p.grupo === v.grupo).length + 1;
    const p = { ...v, id, grupo: v.grupo || id, version, estado: "En revisión", creadoPor: P.u, creadoEn: ahoraISO(), resumen, decisiones: [], alternativaNombre: alt?.nombre, noMenor: menor && alt && alt.key !== menor.key };
    const lista = props.map((x) => (x.grupo === p.grupo && x.estado !== "Rechazada" ? { ...x, estado: "Reemplazada" } : x));
    guardarInv({ ...inv, propuestas: [...lista, p], estado: ESTADOS_CERRADOS.includes(inv.estado) ? inv.estado : "En revisión" }, version > 1 ? `Nueva versión de propuesta (v${version})` : "Propuesta enviada a revisión", `${alt?.nombre || "—"}`);
    setModal(null);
  };
  const decidir = (p, tipo, comentario) => {
    const mapa = { aprobar: "Aprobada", rechazar: "Rechazada", modificar: "Modificaciones solicitadas", cotizaciones: "Más cotizaciones solicitadas", prueba: "Prueba solicitada", direccion: "Pendiente de autorización" };
    const estado = mapa[tipo];
    const dec = { usuario: P.u, fecha: ahoraISO(), accion: estado, comentario };
    const nuevoEstadoInv = tipo === "aprobar" ? "Aprobada" : tipo === "direccion" ? "Pendiente de autorización" : tipo === "prueba" ? "En pruebas" : tipo === "cotizaciones" ? "Esperando cotizaciones" : inv.estado;
    guardarInv({ ...inv, estado: nuevoEstadoInv, propuestas: props.map((x) => (x.id === p.id ? { ...x, estado, decisiones: [...(x.decisiones || []), dec] } : x)) }, `Propuesta: ${estado}`, comentario, { estadoAnterior: inv.estado, estadoNuevo: nuevoEstadoInv });
    setAccion(null);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Propuestas ({props.length})</strong>{P.editarInv && <button className="actbtn" onClick={() => setModal({})} style={{ ...sx.actbtn, background: T.brand }}>+ Nueva propuesta</button>}</div>
      {props.length === 0 && <div style={sx.empty}>Sin propuestas. Elige una alternativa del comparativo y envíala a revisión.</div>}
      {[...props].reverse().map((p) => {
        const r = p.resumen || {};
        const esAutor = p.creadoPor === P.u;
        const pendiente = ["En revisión", "Pendiente de autorización"].includes(p.estado);
        return (
          <div key={p.id} style={{ ...sx.repCard, marginBottom: 10, opacity: p.estado === "Reemplazada" ? 0.65 : 1 }}>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <strong>Propuesta v{p.version} · {p.alternativaNombre || "—"} · {p.proveedor || ""}</strong>
              <Chip T={T} texto={p.estado} {...(["Aprobada", "Aprobada por Dirección"].includes(p.estado) ? { color: T.ok, fondo: T.okSoft } : p.estado === "Rechazada" ? { color: T.bad, fondo: T.badSoft } : { color: T.warn, fondo: T.warnSoft })} />
            </div>
            <div style={{ fontSize: 12.5, color: T.muted, margin: "4px 0 8px" }}>Por {p.creadoPor} · {fmtFH(p.creadoEn)} · Ahorro estimado: mensual {r.ahorro?.mensual != null ? pesos(r.ahorro.mensual) : "—"} / anual {r.ahorro?.anual != null ? pesos(r.ahorro.anual) : "—"} · Inversión {pesos(r.inversion || 0)}</div>
            {[["Justificación", p.justificacion], ["Ventajas", p.ventajas], ["Desventajas", p.desventajas], ["Riesgos", p.riesgos], ["Impacto en condiciones de pago", p.impactoPago], ["Resultado de pruebas", (r.pruebas || []).join("; ")], ["Compromiso de compra", p.compromisoCompra && fmtF(p.compromisoCompra)]].map(([k, v]) => v ? <div key={k} style={{ fontSize: 12.5, padding: "3px 0" }}><span style={{ color: T.muted }}>{k}: </span>{v}</div> : null)}
            {(p.decisiones || []).length > 0 && <div style={{ marginTop: 8, borderTop: `1px solid ${T.lineSoft}`, paddingTop: 6 }}>{p.decisiones.map((d, k) => <div key={k} style={{ fontSize: 12 }}><strong>{d.accion}</strong> · {d.usuario} · {fmtFH(d.fecha)}{d.comentario ? ` — ${d.comentario}` : ""}</div>)}</div>}
            {pendiente && (
              <div className="noprint" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                {esAutor && <span style={{ fontSize: 11.5, color: T.muted }}>No puedes autorizar tu propia propuesta.</span>}
                {!esAutor && P.decidir && <><button className="actbtn" onClick={() => setAccion({ p, tipo: "aprobar" })} style={{ ...sx.actbtn, background: T.ok }}>Aprobar</button><button className="actbtn" onClick={() => setAccion({ p, tipo: "rechazar" })} style={{ ...sx.actbtn, background: T.bad }}>Rechazar</button></>}
                {!esAutor && P.roles.has("supervisor") && [["modificar", "Solicitar modificaciones"], ["cotizaciones", "Solicitar más cotizaciones"], ["prueba", "Solicitar prueba"], ...(p.estado === "En revisión" ? [["direccion", "Enviar a Dirección"]] : [])].map(([k, t]) => <button key={k} className="actbtn" onClick={() => setAccion({ p, tipo: k })} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>{t}</button>)}
              </div>
            )}
            {["Aprobada", "Modificaciones solicitadas"].includes(p.estado) && P.editarInv && <button className="actbtn" onClick={() => setModal({ ...p, version: undefined, id: undefined })} style={{ ...sx.actbtn, marginTop: 10, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Crear nueva versión (conserva la anterior)</button>}
          </div>
        );
      })}
      {accion && (
        <Modal T={T} titulo={{ aprobar: "Aprobar propuesta", rechazar: "Rechazar propuesta", modificar: "Solicitar modificaciones", cotizaciones: "Solicitar más cotizaciones", prueba: "Solicitar prueba", direccion: "Enviar a Dirección" }[accion.tipo]} onCerrar={() => setAccion(null)} ancho={520}>
          <Formulario T={T} sx={sx} inicial={{}} onCancelar={() => setAccion(null)} onGuardar={(v) => decidir(accion.p, accion.tipo, v.comentario)} textoGuardar="Confirmar"
            campos={[{ k: "comentario", label: "Comentarios", tipo: "area", ancho: true, req: ["rechazar", "modificar"].includes(accion.tipo) }]} />
        </Modal>
      )}
      {modal && (
        <Modal T={T} titulo="Propuesta" onCerrar={() => setModal(null)}>
          {alts.length === 0 ? <div style={sx.empty}>Primero registra cotizaciones o soluciones para poder proponer una.</div> : (
            <Formulario T={T} sx={sx} inicial={modal} onCancelar={() => setModal(null)} onGuardar={crear} textoGuardar="Enviar a revisión"
              validar={(v) => {
                const alt = alts.find((a) => a.key === v.alternativa); const menor = [...alts].sort((a, b) => a.costo - b.costo)[0];
                if (nCot < 3 && !String(v.justificacion || "").trim()) return "Hay menos de tres cotizaciones: la justificación es obligatoria.";
                if (alt && menor && alt.key !== menor.key && !String(v.justificacion || "").trim()) return "Recomendaste una alternativa que no es la de menor costo: justifícalo.";
                return "";
              }}
              campos={[{ k: "alternativa", label: "Alternativa recomendada", tipo: "select", opciones: alts.map((a) => [a.key, `${a.nombre} — ${pesos(a.costo)}${a.tipo === "Solución" ? " (solución)" : ""}`]), req: true }, { k: "proveedor", label: "Proveedor recomendado", lista: "dp-provs3" }, { k: "justificacion", label: `Justificación${nCot < 3 ? " (obligatoria: menos de 3 cotizaciones)" : ""}`, tipo: "area", ancho: true }, { k: "ventajas", label: "Ventajas", tipo: "area", ancho: true }, { k: "desventajas", label: "Desventajas", tipo: "area", ancho: true }, { k: "riesgos", label: "Riesgos", tipo: "area", ancho: true }, { k: "impactoPago", label: "Impacto en condiciones de pago" }, { k: "compromisoCompra", label: "Fecha compromiso de compra", tipo: "date" }]} />
          )}
        </Modal>
      )}
    </div>
  );
}

/* ---------- Implementación ---------- */
function TabImplementacion({ T, sx, inv, guardarInv, P, invsTodas }) {
  const [modal, setModal] = useState(null);
  const aprobada = (inv.propuestas || []).filter((p) => ["Aprobada", "Aprobada por Dirección"].includes(p.estado)).slice(-1)[0];
  const lista = inv.implementaciones || [];
  if (!aprobada && !lista.length) return <div style={sx.empty}>Aún no hay una propuesta aprobada. Al aprobarse se genera la tarea de implementación para Compras.</div>;
  const folioRepetido = (v) => invsTodas.some((i) => (i.implementaciones || []).some((m) => m.id !== v.id && ((v.folioFactura && m.folioFactura === v.folioFactura) || (v.folioOC && m.folioOC === v.folioOC))));
  const guardar = (v) => {
    const id = v.id || nuevoId("im");
    const r = { ...v, id, propuestaId: aprobada?.id, ...(v.validadoPor ? {} : {}) };
    guardarInv({ ...inv, implementaciones: lista.some((x) => x.id === id) ? lista.map((x) => (x.id === id ? r : x)) : [...lista, r], estado: inv.estado === "Aprobada" ? "En implementación" : inv.estado }, "Compra de implementación registrada", `${v.proveedor || ""} · ${v.cantidad} · pagado ${pesos(num(v.precioPagado))}`);
    setModal(null);
  };
  const validar = (m) => guardarInv({ ...inv, estado: "En comprobación de resultados", implementaciones: lista.map((x) => (x.id === m.id ? { ...x, validadoPor: P.u, fechaValidacion: hoyISO() } : x)) }, "Ahorro real validado", `${pesos(ahorroRealDe(m))}`);
  const alt = aprobada && alternativasDe(inv).find((a) => a.key === aprobada.alternativa);
  const totalReal = lista.filter((m) => m.validadoPor).reduce((t, m) => t + ahorroRealDe(m), 0);
  return (
    <div>
      {aprobada && <div style={{ ...sx.repCard, marginBottom: 12 }}>
        <strong>Tarea para Compras:</strong> implementar "{aprobada.alternativaNombre}" · proveedor {aprobada.proveedor || "—"} · compromiso de compra {fmtF(aprobada.compromisoCompra)}. Aprobada {fmtF((aprobada.decisiones || []).slice(-1)[0]?.fecha)} por {(aprobada.decisiones || []).slice(-1)[0]?.usuario || "—"}.
      </div>}
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Compras relacionadas · Ahorro real validado acumulado: {pesos(totalReal)}</strong>{P.implementar && <button className="actbtn" onClick={() => setModal({ proveedor: aprobada?.proveedor, precioAutorizado: alt?.k ? alt.k.precioUnit : alt?.costo, referencia: costoActual(inv) || "" })} style={{ ...sx.actbtn, background: T.brand }}>+ Registrar compra</button>}</div>
      <TablaRegistros T={T} sx={sx} vacio="Sin compras registradas." puedeEditar={P.implementar} filas={lista} onEditar={(f) => setModal(f)}
        columnas={[{ t: "Fecha", v: (f) => fmtF(f.fechaCompra) }, { t: "Proveedor", v: (f) => f.proveedor }, { t: "OC / Factura", v: (f) => [f.folioOC, f.folioFactura].filter(Boolean).join(" / ") || "—" }, { t: "Cantidad", v: (f) => f.cantidad }, { t: "Autorizado", v: (f) => pesos(num(f.precioAutorizado)) }, { t: "Pagado", v: (f) => <span style={{ color: num(f.precioAutorizado) && num(f.precioPagado) > num(f.precioAutorizado) ? T.bad : undefined }}>{pesos(num(f.precioPagado))}</span> }, { t: "Recepción", v: (f) => `${f.resultadoRecepcion || "—"}${f.calidadOk ? " · calidad OK" : ""}` }, { t: "Ahorro real", v: (f) => <strong style={{ color: ahorroRealDe(f) < 0 ? T.bad : T.ok }}>{pesos(ahorroRealDe(f))}</strong> }, { t: "Validación", v: (f) => (f.validadoPor ? `${f.validadoPor} · ${fmtF(f.fechaValidacion)}` : "Pendiente") }]}
        extra={(f) => !f.validadoPor && P.validarAhorro && <button className="actbtn" onClick={() => validar(f)} style={{ ...sx.actbtn, fontSize: 11, padding: "4px 10px", background: T.ok }}>Validar ahorro</button>} />
      <div style={{ fontSize: 11.5, color: T.muted, marginTop: 8 }}>Ahorro real = (costo unitario de referencia validado − costo unitario real) × cantidad. Puede ser negativo (sobrecosto). En productos con precio de mercado muy variable, captura una referencia comparable del mismo periodo y documéntala en observaciones. Solo la validación del analista (no del auditor) lo hace contar en los indicadores.</div>
      {modal && (
        <Modal T={T} titulo="Compra de implementación" onCerrar={() => setModal(null)}>
          <Formulario T={T} sx={sx} inicial={modal} onCancelar={() => setModal(null)} onGuardar={guardar}
            validar={(v) => (folioRepetido(v) ? "Ese folio de factura u orden de compra ya está registrado (evita duplicar compras)." : "")}
            campos={[{ k: "proveedor", label: "Proveedor seleccionado" }, { k: "fechaCompra", label: "Fecha de compra", tipo: "date", req: true }, { k: "folioOC", label: "Folio de orden de compra (CONTPAQi)" }, { k: "folioFactura", label: "Folio de compra o factura" }, { k: "cantidad", label: "Cantidad adquirida (unidad comparable)", tipo: "number", req: true }, { k: "precioAutorizado", label: "Precio unitario autorizado", tipo: "number" }, { k: "precioPagado", label: "Precio unitario realmente pagado", tipo: "number", req: true }, { k: "costosAdicionales", label: "Costos adicionales reales (total)", tipo: "number" }, { k: "referencia", label: "Costo unitario de referencia validado", tipo: "number", req: true }, { k: "fechaRecepcion", label: "Fecha de recepción", tipo: "date" }, { k: "resultadoRecepcion", label: "Resultado de recepción", tipo: "select", opciones: ["Completa", "Parcial", "Rechazada"] }, { k: "calidadOk", label: "Cumple calidad", tipo: "check" }, { k: "incidencias", label: "Incidencias", tipo: "area", ancho: true }, { k: "obs", label: "Observaciones / referencia de mercado", tipo: "area", ancho: true }, { k: "evidencia", label: "Evidencias (enlace o descripción)", ancho: true }]} />
        </Modal>
      )}
    </div>
  );
}

function TabBitacora({ T, sx, inv, guardarInv }) {
  const [m, setM] = useState(false);
  const bit = [...(inv.bitacora || [])].reverse();
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}><strong>Bitácora de seguimiento</strong><button className="actbtn" onClick={() => setM(true)} style={{ ...sx.actbtn, background: T.brand }}>+ Registrar avance / comentario</button></div>
      {bit.length === 0 && <div style={sx.empty}>Sin movimientos.</div>}
      <div style={{ display: "grid", gap: 8 }}>
        {bit.map((b) => (
          <div key={b.id} style={{ ...sx.repCard, padding: "10px 14px" }}>
            <div style={{ fontSize: 12, color: T.muted }}>{fmtFH(b.fecha)} · {b.usuario}{b.estadoNuevo ? ` · ${b.estadoAnterior} → ${b.estadoNuevo}` : ""}</div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{b.actividad}</div>
            {b.comentario && <div style={{ fontSize: 12.5 }}>{b.comentario}</div>}
            {b.proxima && <div style={{ fontSize: 12, color: T.muted }}>Próxima: {b.proxima} · {b.responsable || "—"} · {fmtF(b.fechaCompromiso)}</div>}
            {b.evidencia && <div style={{ fontSize: 12, color: T.muted }}>Evidencia: {b.evidencia}</div>}
          </div>
        ))}
      </div>
      {m && (
        <Modal T={T} titulo="Registrar avance" onCerrar={() => setM(false)}>
          <Formulario T={T} sx={sx} inicial={{}} onCancelar={() => setM(false)}
            onGuardar={(v) => { const nuevo = v.proxima ? { ...inv, proxima: { actividad: v.proxima, responsable: v.responsable, fecha: v.fechaCompromiso } } : inv; guardarInv(nuevo, v.actividad, v.comentario, { proxima: v.proxima, responsable: v.responsable, fechaCompromiso: v.fechaCompromiso, evidencia: v.evidencia }); setM(false); }}
            campos={[{ k: "actividad", label: "Actividad realizada", req: true, ancho: true }, { k: "comentario", label: "Comentario / solicitud de información", tipo: "area", ancho: true }, { k: "evidencia", label: "Evidencia (enlace o descripción)" }, { k: "proxima", label: "Próxima actividad" }, { k: "responsable", label: "Responsable", lista: "dp-usuarios" }, { k: "fechaCompromiso", label: "Fecha compromiso", tipo: "date" }]} />
        </Modal>
      )}
    </div>
  );
}

/* ---------- Directorio de proveedores ---------- */
function Directorio({ T, sx, provs, setProvs, invs, P }) {
  const [modal, setModal] = useState(null); const [q, setQ] = useState("");
  const lista = provs.filter((p) => !q || `${p.nombre} ${p.razonSocial || ""} ${p.categorias || ""}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const guardar = (v) => {
    const dup = provs.find((p) => p.id !== v.id && (p.nombre.trim().toLowerCase() === v.nombre.trim().toLowerCase() || (v.rfc && p.rfc && p.rfc.toUpperCase() === v.rfc.toUpperCase())));
    if (dup) return window.alert(`Ya existe un proveedor con ese nombre o RFC: ${dup.nombre}.`);
    const id = v.id || nuevoId("p");
    const r = { ...v, id, registradoPor: v.registradoPor || P.u, registradoEn: v.registradoEn || ahoraISO() };
    setProvs((prev) => (prev.some((x) => x.id === id) ? prev.map((x) => (x.id === id ? r : x)) : [...prev, r]));
    setModal(null);
  };
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Directorio de proveedores</h1><button className="actbtn" onClick={() => setModal({ estado: "Prospecto", pais: "México" })} style={{ ...sx.actbtn, background: T.brand }}>+ Nuevo proveedor</button></div>
      <input className="sel" style={{ ...sx.sel, maxWidth: 320, marginBottom: 12 }} placeholder="Buscar por nombre o categoría" value={q} onChange={(e) => setQ(e.target.value)} />
      <TablaRegistros T={T} sx={sx} vacio="Sin proveedores en el directorio." filas={lista} onEditar={setModal}
        columnas={[{ t: "Proveedor", v: (f) => <strong>{f.nombre}</strong> }, { t: "Estado", v: (f) => <Chip T={T} texto={f.estado} /> }, { t: "Categorías", v: (f) => f.categorias }, { t: "Contacto", v: (f) => [f.contacto, f.telefono || f.whatsapp, f.correo].filter(Boolean).join(" · ") }, { t: "Ubicación", v: (f) => [f.ciudad, f.estadoGeo].filter(Boolean).join(", ") }, { t: "Pago", v: (f) => [f.condPago, f.diasCredito ? `${f.diasCredito} d` : ""].filter(Boolean).join(" · ") }, { t: "Investigaciones", v: (f) => invs.filter((i) => (i.contactos || []).some((c) => c.provId === f.id) || (i.cotizaciones || []).some((c) => c.proveedor === f.nombre)).map((i) => i.folio).join(", ") || "—" }]} />
      {modal && (
        <Modal T={T} titulo="Proveedor" onCerrar={() => setModal(null)}>
          <Formulario T={T} sx={sx} inicial={modal} onCancelar={() => setModal(null)} onGuardar={guardar}
            campos={[{ k: "nombre", label: "Nombre comercial", req: true }, { k: "razonSocial", label: "Razón social" }, { k: "rfc", label: "RFC" }, { k: "tipo", label: "Tipo de proveedor", tipo: "select", opciones: ["Fabricante", "Distribuidor", "Mayorista", "Importador", "Servicio", "Otro"] }, { k: "categorias", label: "Categorías de productos" }, { k: "estado", label: "Estado", tipo: "select", opciones: ESTADOS_PROV, req: true }, { k: "contacto", label: "Nombre del contacto" }, { k: "telefono", label: "Teléfono" }, { k: "whatsapp", label: "WhatsApp" }, { k: "correo", label: "Correo electrónico", tipo: "email" }, { k: "web", label: "Página web" }, { k: "ciudad", label: "Ciudad" }, { k: "estadoGeo", label: "Estado (geográfico)" }, { k: "pais", label: "País" }, { k: "direccion", label: "Dirección", ancho: true }, { k: "medio", label: "Medio por el que se encontró" }, { k: "factura", label: "Facturación disponible", tipo: "select", opciones: ["Sí", "No"] }, { k: "condPago", label: "Condiciones generales de pago" }, { k: "diasCredito", label: "Días de crédito", tipo: "number" }, { k: "capacidad", label: "Capacidad de suministro" }, { k: "referencias", label: "Referencias comerciales", tipo: "area", ancho: true }, { k: "documentos", label: "Documentación (enlaces)", ancho: true }, { k: "obs", label: "Observaciones", tipo: "area", ancho: true }, { k: "validadoPara", label: "Validado para productos (los demás: pendiente de evaluación)", ancho: true }]} />
        </Modal>
      )}
    </div>
  );
}

/* ---------- Vistas globales ---------- */
function CotizacionesGlobal({ T, sx, invs, abrir }) {
  const filas = invs.filter((i) => alternativasDe(i).length).map((i) => ({ i, alts: alternativasDe(i), act: costoActual(i) }));
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Cotizaciones y comparativos</h1></div>
      {filas.length === 0 && <div style={sx.empty}>Aún no hay cotizaciones. Se registran dentro de cada investigación.</div>}
      {filas.map(({ i, alts, act }) => {
        const mejor = [...alts].sort((a, b) => a.costo - b.costo)[0];
        return (
          <div key={i.id} onClick={() => abrir(i.id)} style={{ ...sx.repCard, marginBottom: 8, cursor: "pointer" }}>
            <strong>{i.folio} · {i.producto}</strong> <span style={{ color: T.muted, fontSize: 12.5 }}>· {alts.length} alternativa(s) · actual {act ? pesos(act) : "pendiente"}</span>
            <div style={{ fontSize: 12.5, marginTop: 4 }}>Mejor costo: <strong>{mejor.nombre}</strong> {pesos(mejor.costo)}{mejor.ahorro.mensual != null && <> · ahorro mensual {pesos(mejor.ahorro.mensual)}</>}</div>
          </div>
        );
      })}
    </div>
  );
}
function PropuestasGlobal({ T, sx, invs, abrir }) {
  const filas = invs.flatMap((i) => (i.propuestas || []).map((p) => ({ i, p }))).sort((a, b) => (b.p.creadoEn || "").localeCompare(a.p.creadoEn || ""));
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Propuestas y autorizaciones</h1></div>
      <TablaRegistros T={T} sx={sx} vacio="Sin propuestas todavía." filas={filas.map((x) => ({ ...x, id: x.p.id }))} puedeEditar={false}
        columnas={[{ t: "Investigación", v: (f) => <button onClick={() => abrir(f.i.id)} style={{ border: "none", background: "none", color: T.brand, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{f.i.folio} · {f.i.producto}</button> }, { t: "Versión", v: (f) => `v${f.p.version}` }, { t: "Alternativa", v: (f) => f.p.alternativaNombre }, { t: "Por", v: (f) => f.p.creadoPor }, { t: "Ahorro anual est.", v: (f) => (f.p.resumen?.ahorro?.anual != null ? pesos(f.p.resumen.ahorro.anual) : "—") }, { t: "Estado", v: (f) => <Chip T={T} texto={f.p.estado} {...colorEstado(T, f.p.estado)} /> }]} />
    </div>
  );
}
function ImplementacionGlobal({ T, sx, invs, abrir }) {
  const filas = invs.filter((i) => (i.propuestas || []).some((p) => ["Aprobada", "Aprobada por Dirección"].includes(p.estado)) || (i.implementaciones || []).length).map((i) => ({ i, a: ahorroConsolidado(i), id: i.id }));
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Implementación y ahorros</h1></div>
      <TablaRegistros T={T} sx={sx} vacio="Aún no hay propuestas aprobadas." filas={filas} puedeEditar={false}
        columnas={[{ t: "Investigación", v: (f) => <button onClick={() => abrir(f.i.id)} style={{ border: "none", background: "none", color: T.brand, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{f.i.folio} · {f.i.producto}</button> }, { t: "Estado", v: (f) => f.i.estado }, { t: "Compras", v: (f) => (f.i.implementaciones || []).length }, { t: "Ahorro potencial (anual)", v: (f) => pesos(f.a.potencialAnual) }, { t: "Ahorro aprobado (anual)", v: (f) => pesos(f.a.aprobadoAnual) }, { t: "Ahorro real comprobado", v: (f) => <strong style={{ color: f.a.real < 0 ? T.bad : T.ok }}>{pesos(f.a.real)}</strong> }]} />
      <div style={{ fontSize: 11.5, color: T.muted, marginTop: 8 }}>Potencial, aprobado y real se muestran por separado; el potencial no suma alternativas distintas de una misma necesidad.</div>
    </div>
  );
}

/* ---------- Reportes ---------- */
function Reportes({ T, sx, invs }) {
  const [tipo, setTipo] = useState("semanal");
  const hoy = hoyISO(), desde = tipo === "semanal" ? sumaDias(hoy, -7) : `${hoy.slice(0, 8)}01`;
  const en = (iso) => iso && iso.slice(0, 10) >= desde;
  const con = invs.map((i) => ({ i, a: ahorroConsolidado(i) }));
  const filas = [];
  const add = (t, v) => filas.push([t, v]);
  add("Periodo", `${fmtF(desde)} a ${fmtF(hoy)}`);
  add("Investigaciones iniciadas", invs.filter((i) => en(i.inicio || i.creadoEn)).map((i) => i.folio).join(", ") || "0");
  add("Investigaciones terminadas", invs.filter((i) => ESTADOS_CERRADOS.includes(i.estado) && en(i.cerradaEn)).map((i) => `${i.folio} (${i.estado})`).join(", ") || "0");
  add("Vencidas", invs.filter(vencida).map((i) => i.folio).join(", ") || "0");
  add("Bloqueadas (motivo)", invs.filter((i) => i.bloqueo).map((i) => `${i.folio}: ${i.bloqueo.motivo} — depende de ${i.bloqueo.dependeDe}`).join(" | ") || "0");
  add("Propuestas pendientes de decisión", invs.flatMap((i) => (i.propuestas || []).filter((p) => ["En revisión", "Pendiente de autorización"].includes(p.estado)).map(() => i.folio)).join(", ") || "0");
  add("Ahorro potencial identificado (anual)", pesos(con.reduce((t, x) => t + x.a.potencialAnual, 0)));
  add("Ahorro aprobado (anual)", pesos(con.reduce((t, x) => t + x.a.aprobadoAnual, 0)));
  add("Ahorro real comprobado (acumulado)", pesos(con.reduce((t, x) => t + x.a.real, 0)));
  if (tipo === "semanal") {
    add("Avances por producto", invs.map((i) => { const n = (i.bitacora || []).filter((b) => en(b.fecha)).length; return n ? `${i.producto}: ${n}` : null; }).filter(Boolean).join(" | ") || "Sin avances");
    add("Actividades comprometidas próxima semana", invs.filter((i) => i.proxima?.fecha && i.proxima.fecha > hoy && i.proxima.fecha <= sumaDias(hoy, 7)).map((i) => `${i.folio}: ${i.proxima.actividad} (${i.proxima.responsable}, ${fmtF(i.proxima.fecha)})`).join(" | ") || "Ninguna");
  } else {
    add("Productos con mayores ahorros", [...con].sort((a, b) => b.a.potencialAnual - a.a.potencialAnual).slice(0, 5).filter((x) => x.a.potencialAnual > 0).map((x) => `${x.i.producto}: ${pesos(x.a.potencialAnual)}`).join(" | ") || "—");
    add("Proveedores nuevos implementados", [...new Set(invs.flatMap((i) => (i.implementaciones || []).map((m) => m.proveedor)).filter(Boolean))].join(", ") || "—");
    const cer = invs.filter((i) => ESTADOS_CERRADOS.includes(i.estado) && i.cerradaEn);
    add("Cumplimiento de fechas", cer.length ? pct((cer.filter((i) => !i.compromiso || i.cerradaEn.slice(0, 10) <= i.compromiso).length / cer.length) * 100) : "—");
    add("Propuestas rechazadas y motivos", invs.flatMap((i) => (i.propuestas || []).filter((p) => p.estado === "Rechazada").map((p) => `${i.folio}: ${(p.decisiones || []).slice(-1)[0]?.comentario || ""}`)).join(" | ") || "—");
    add("Investigaciones sin resultado favorable", invs.filter((i) => i.estado === "Cerrada sin mejora").map((i) => `${i.folio}: ${i.resultadoFinal || ""}`).join(" | ") || "—");
  }
  const csv = () => {
    const txt = "﻿" + filas.map(([k, v]) => `"${String(k).replace(/"/g, '""')}","${String(v).replace(/"/g, '""')}"`).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" })); a.download = `reporte-${tipo}-proveedores-${hoy}.csv`; a.click();
  };
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Reportes</h1>
        <div className="noprint" style={{ display: "flex", gap: 8 }}>
          <select className="sel" style={{ ...sx.sel, width: "auto" }} value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="semanal">Semanal (para Ricardo)</option><option value="mensual">Mensual</option></select>
          <button className="actbtn" onClick={csv} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Descargar Excel (CSV)</button>
          <button className="actbtn" onClick={() => window.print()} style={{ ...sx.actbtn, background: T.brand }}>Imprimir / PDF</button>
        </div>
      </div>
      <div style={sx.repCard}>
        {filas.map(([k, v]) => <div key={k} style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 12, padding: "8px 0", borderTop: `1px solid ${T.lineSoft}`, fontSize: 13 }}><span style={{ color: T.muted, fontWeight: 600 }}>{k}</span><span>{v}</span></div>)}
      </div>
      <div style={{ fontSize: 11.5, color: T.muted, marginTop: 8 }}>El reporte se calcula en vivo con lo capturado; el envío automático programado cada semana/mes aún no está activado (se puede agendar después).</div>
    </div>
  );
}

/* ---------- Configuración (solo dueños) ---------- */
function Configuracion({ T, sx, config, setConfig, plazos }) {
  const usuarios = config.filter((x) => x && x.k === "usuario");
  const [u, setU] = useState(""); const [r, setR] = useState("auditor");
  const agregar = () => { if (!u.trim()) return; setConfig([...config.filter((x) => !(x.k === "usuario" && x.usuario === u.trim() && x.rol === r)), { k: "usuario", usuario: u.trim(), rol: r }]); setU(""); };
  const setPlazo = (k, v) => setConfig([...config.filter((x) => !(x && x.k === "plazos")), { k: "plazos", ...plazos, [k]: num(v) }]);
  return (
    <div>
      <div style={sx.h1row}><h1 style={sx.h1}>Configuración</h1></div>
      <div style={{ ...sx.repCard, marginBottom: 14 }}>
        <strong>Roles por usuario</strong>
        <div style={{ fontSize: 12, color: T.muted, margin: "4px 0 10px" }}>Los dueños son Supervisor y Dirección. Jesús (jesus_segura) es Auditor por defecto. Escribe el usuario exacto (ej. el de Ana o Rubén) y elige su rol. Un usuario puede tener varios roles.</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input className="sel" style={{ ...sx.sel, maxWidth: 260 }} placeholder="usuario" value={u} onChange={(e) => setU(e.target.value)} />
          <select className="sel" style={{ ...sx.sel, width: "auto" }} value={r} onChange={(e) => setR(e.target.value)}>{Object.entries(ROLES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <button className="actbtn" onClick={agregar} style={{ ...sx.actbtn, background: T.brand }}>Agregar</button>
        </div>
        {usuarios.map((x) => <div key={`${x.usuario}${x.rol}`} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderTop: `1px solid ${T.lineSoft}`, fontSize: 13 }}><span>{x.usuario} · {ROLES[x.rol]}</span><button onClick={() => setConfig(config.filter((y) => y !== x))} style={{ border: "none", background: "none", color: T.bad, cursor: "pointer", fontFamily: "inherit" }}>Quitar</button></div>)}
        {!usuarios.length && <div style={{ fontSize: 12, color: T.muted }}>Sin roles adicionales.</div>}
      </div>
      <div style={sx.repCard}>
        <strong>Plazos de alertas</strong>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 10 }}>
          {[["critica", "Crítica sin avance (horas)"], ["ordinaria", "Ordinaria sin avance (días hábiles)"], ["aviso", "Aviso antes de fecha (días)"]].map(([k, t]) => <label key={k} style={{ fontSize: 12, color: T.muted }}>{t}<input className="sel" style={{ ...sx.sel, width: 110, display: "block", marginTop: 4 }} type="number" value={plazos[k]} onChange={(e) => setPlazo(k, e.target.value)} /></label>)}
        </div>
      </div>
    </div>
  );
}
