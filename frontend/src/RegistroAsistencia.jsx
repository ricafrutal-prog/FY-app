import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "./auth";
import Checador from "./Checador.jsx";
import RangoFechas from "./RangoFechas.jsx";
import HoraInput from "./HoraInput.jsx";
import { fechaLocalISO, sumarDias, diaDeSemana, fechaDDMMAAAA, horasEntre, fmtHoras, minutosTarde, horarioDe, TOLERANCIA_MIN } from "./asistenciaUtil";
import { diasLaborales, ordenGrupo } from "./nominaUtil";

// Control financiero › Registro de asistencia: todo lo que se checa en los equipos de cada lugar.
const PRUEBA = "Prueba";
const VIA = { rostro: "Rostro", pin: "PIN", sucursal: "Huella", celular: "Celular" };
const ESTATUS = ["A tiempo", "Retardo", "Sin salida", "En turno", "No checó"];

async function llamar(metodo, url, cuerpo) {
  const r = await apiFetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error || "No se pudo completar la acción");
  return d;
}

// Una fila por persona y día. Quien debía trabajar y no checó solo aparece si ese día su lugar ya usaba el
// checador (alguien más checó ahí); si no, no se puede saber si faltó.
export function filasAsistencia({ checadas, personal, hoy }, desde, hasta) {
  const filas = [], hechas = new Set(), conUso = new Set();
  const buscar = new Map(personal.map((p) => [`${p.sucursal}|${p.nombre}`, p]));
  checadas.forEach((c) => {
    if (c.entrada || c.salida) conUso.add(`${c.sucursal}|${c.fecha}`);
    if (!c.entrada && !c.salida && !(c.correcciones || []).length) return;
    const p = buscar.get(`${c.sucursal}|${c.empleado}`) || (c.sucursal === PRUEBA ? personal.find((x) => x.nombre === c.empleado) : null), h = horarioDe(p);
    const tarde = minutosTarde(c, h);
    hechas.add(`${c.sucursal}|${c.fecha}|${c.empleado}`);
    const ult = (c.eventos || []).filter((e) => e.tipo !== "anulada").slice(-1)[0];
    filas.push({
      id: c.id, fecha: c.fecha, sucursal: c.sucursal, empleado: c.empleado, puesto: p?.puesto || "", entrada: c.entrada || "", salida: c.salida || "", horario: h,
      horas: horasEntre(c.entrada, c.salida), tarde: tarde > TOLERANCIA_MIN ? tarde : 0,
      estatus: !c.entrada ? "No checó" : tarde > TOLERANCIA_MIN ? "Retardo" : !c.salida ? (c.fecha === hoy ? "En turno" : "Sin salida") : "A tiempo",
      sinSalida: !!c.entrada && !c.salida && c.fecha !== hoy, via: VIA[ult?.via] || "", avisos: [...new Set((c.eventos || []).flatMap((e) => e.avisos || []))], correcciones: c.correcciones || [],
    });
  });
  for (let f = desde; f <= hasta && f <= hoy; f = sumarDias(f, 1)) {
    personal.forEach((p) => {
      if (!conUso.has(`${p.sucursal}|${f}`) || hechas.has(`${p.sucursal}|${f}|${p.nombre}`)) return;
      if ((p.fechaAlta && p.fechaAlta > f) || (p.fechaBaja && p.fechaBaja <= f) || !diasLaborales(p).includes(diaDeSemana(f))) return;
      filas.push({ id: `sin|${p.sucursal}|${f}|${p.nombre}`, fecha: f, sucursal: p.sucursal, empleado: p.nombre, puesto: p.puesto, entrada: "", salida: "", horario: horarioDe(p), horas: 0, tarde: 0, estatus: "No checó", via: "", avisos: [], correcciones: [] });
    });
  }
  return filas.sort((a, b) => b.fecha.localeCompare(a.fecha) || ordenGrupo(a.sucursal) - ordenGrupo(b.sucursal) || a.sucursal.localeCompare(b.sucursal, "es") || a.empleado.localeCompare(b.empleado, "es"));
}

export default function RegistroAsistencia({ onCerrarSesion, AccountMenu, AIExportMenu, PrintHeader, sx, T }) {
  const [vista, setVista] = useState("asistencia");
  const props = { sx, T };
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <header style={sx.header} className="noprint">
        <div style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 15 }}>Registro de asistencia</div>
        <AccountMenu onCerrarSesion={onCerrarSesion} />
      </header>
      <main style={sx.main}>
        <div className="noprint" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
          {[["asistencia", "Asistencia"], ["equipos", "Equipos"], ["red", "Wi-Fi y ubicación"]].map(([k, t]) => <button key={k} aria-pressed={vista === k} onClick={() => setVista(k)} style={{ border: `1px solid ${vista === k ? T.brand : T.line}`, background: vista === k ? T.brandSoft : T.card, color: vista === k ? T.brand : T.ink, fontSize: 12.5, fontWeight: 600, padding: "7px 14px", borderRadius: 99, cursor: "pointer", fontFamily: "inherit" }}>{t}</button>)}
        </div>
        {vista === "asistencia" && <Asistencia {...props} AIExportMenu={AIExportMenu} PrintHeader={PrintHeader} />}
        {vista === "equipos" && <Equipos {...props} />}
        {vista === "red" && <Checador soloRed />}
      </main>
    </div>
  );
}

function Asistencia({ sx, T, AIExportMenu, PrintHeader }) {
  const hoyLocal = fechaLocalISO();
  const [rango, setRango] = useState({ desde: hoyLocal, hasta: hoyLocal });
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [f, setF] = useState({ lugar: "", estatus: "", q: "" });
  const [editar, setEditar] = useState(null);

  const cargar = useCallback(async () => {
    try { const d = await llamar("GET", `/api/asistencia/registro?desde=${rango.desde}&hasta=${rango.hasta}`); setDatos({ ...d, ...rango }); setError(""); } catch (e) { setError(e.message); }
  }, [rango]);
  useEffect(() => { cargar(); const i = setInterval(cargar, 60000); return () => clearInterval(i); }, [cargar]);

  const todas = useMemo(() => (datos ? filasAsistencia(datos, datos.desde, datos.hasta) : []), [datos]);
  const lugares = useMemo(() => [...new Set([...(datos?.personal || []).filter((p) => !p.fechaBaja).map((p) => p.sucursal), ...todas.map((x) => x.sucursal)])].filter((s) => s !== PRUEBA).sort((a, b) => ordenGrupo(a) - ordenGrupo(b) || a.localeCompare(b, "es")), [datos, todas]);
  const hayPruebas = todas.some((x) => x.sucursal === PRUEBA);
  // Las pruebas nunca se mezclan con la asistencia real: solo se ven al elegirlas.
  const base = todas.filter((x) => (f.lugar ? x.sucursal === f.lugar : x.sucursal !== PRUEBA) && (!f.q || x.empleado.toLowerCase().includes(f.q.toLowerCase())));
  const filas = base.filter((x) => !f.estatus || x.estatus === f.estatus || (f.estatus === "Sin salida" && x.sinSalida));
  const cuenta = (e) => base.filter((x) => (e === "Sin salida" ? x.sinSalida : x.estatus === e)).length;
  const color = { "A tiempo": T.ok, Retardo: T.warn, "Sin salida": T.bad, "En turno": T.brand, "No checó": T.bad };
  const nota = (x) => [x.via === "PIN" && "Con PIN", ...x.avisos, x.correcciones.length > 0 && "Corregida"].filter(Boolean).join(" · ");
  const columnas = [
    { titulo: "Fecha", valor: (x) => fechaDDMMAAAA(x.fecha) }, { titulo: "Lugar", valor: (x) => x.sucursal }, { titulo: "Empleado", valor: (x) => x.empleado }, { titulo: "Puesto", valor: (x) => x.puesto },
    { titulo: "Horario", valor: (x) => (x.horario ? `${x.horario.entrada} a ${x.horario.salida}` : "") }, { titulo: "Entrada", valor: (x) => x.entrada }, { titulo: "Salida", valor: (x) => x.salida }, { titulo: "Horas", valor: (x) => (x.horas ? fmtHoras(x.horas) : "") },
    { titulo: "Estatus", valor: (x) => x.estatus }, { titulo: "Min. tarde", valor: (x) => x.tarde || "" }, { titulo: "Notas", valor: nota },
  ];
  const titulo = `Registro de asistencia ${fechaDDMMAAAA(rango.desde)}${rango.hasta !== rango.desde ? ` a ${fechaDDMMAAAA(rango.hasta)}` : ""}${f.lugar ? ` · ${f.lugar}` : ""}`;
  const th = { padding: "9px 10px", textAlign: "left", fontSize: 11.5, fontWeight: 700, color: T.muted, background: T.paper, borderBottom: `1px solid ${T.line}`, whiteSpace: "nowrap" };
  const td = { padding: "10px", fontSize: 13, borderTop: `1px solid ${T.lineSoft}`, whiteSpace: "nowrap" };
  const sel = { ...sx.sel, width: "auto", fontSize: 13, padding: "8px 11px" };
  const borrarPruebas = async () => { if (!window.confirm("¿Borrar todas las checadas de prueba? La asistencia real no se toca.")) return; try { await llamar("DELETE", "/api/asistencia/pruebas"); setF({ ...f, lugar: "" }); await cargar(); } catch (e) { setError(e.message); } };

  return (
    <>
      <PrintHeader titulo={titulo} />
      <div style={sx.h1row} className="noprint"><h1 style={sx.h1}>Asistencia</h1><AIExportMenu titulo={titulo} columnas={columnas} filas={filas} /></div>
      <div className="noprint" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        <RangoFechas desde={rango.desde} hasta={rango.hasta} max={hoyLocal} onChange={(desde, hasta) => setRango({ desde, hasta })} />
        <select aria-label="Lugar" className="sel" style={sel} value={f.lugar} onChange={(e) => setF({ ...f, lugar: e.target.value })}><option value="">Todos los lugares</option>{lugares.map((l) => <option key={l}>{l}</option>)}{(hayPruebas || f.lugar === PRUEBA) && <option value={PRUEBA}>Prueba</option>}</select>
        <select aria-label="Estatus" className="sel" style={sel} value={f.estatus} onChange={(e) => setF({ ...f, estatus: e.target.value })}><option value="">Todos los estatus</option>{ESTATUS.map((l) => <option key={l}>{l}</option>)}</select>
        <input aria-label="Buscar empleado" className="sel" style={{ ...sel, width: 200 }} placeholder="Buscar empleado" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        {f.lugar === PRUEBA && <button className="actbtn" onClick={borrarPruebas} style={{ ...sx.actbtn, background: T.card, color: T.bad, border: `1px solid ${T.line}` }}>Borrar pruebas</button>}
      </div>
      {hayPruebas && f.lugar !== PRUEBA && <div className="noprint" style={{ fontSize: 12.5, color: T.muted, marginBottom: 12 }}>Hay checadas de prueba en estas fechas. Para verlas elige el lugar "Prueba".</div>}
      {error && <div role="alert" style={{ color: T.bad, fontSize: 13, marginBottom: 12 }}>{error}</div>}
      {!datos ? !error && <div style={sx.empty}>Cargando…</div> : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginBottom: 16 }}>
            {ESTATUS.map((e) => <div key={e} style={{ ...sx.repCard, padding: "12px 14px" }}><div style={{ fontSize: 12, color: T.muted }}>{e}</div><strong style={{ fontSize: 22, color: cuenta(e) ? color[e] : T.ink }}>{cuenta(e)}</strong></div>)}
          </div>
          {filas.length === 0 ? <div style={sx.empty}>{base.length ? "Nadie tiene ese estatus en estas fechas." : "No hay checadas en estas fechas."}</div> : (
            <div style={{ overflowX: "auto", border: `1px solid ${T.line}`, borderRadius: 12, background: T.card }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["Fecha", "Lugar", "Empleado", "Horario", "Entrada", "Salida", "Horas", "Estatus", "Notas"].map((h) => <th key={h} style={th}>{h}</th>)}<th style={th} className="noprint" /></tr></thead>
                <tbody>
                  {filas.map((x) => (
                    <tr key={x.id}>
                      <td style={td}>{fechaDDMMAAAA(x.fecha)}</td><td style={td}>{x.sucursal}</td>
                      <td style={{ ...td, fontWeight: 600 }}>{x.empleado}{x.puesto && <div style={{ fontSize: 11.5, color: T.muted, fontWeight: 400 }}>{x.puesto}</div>}</td>
                      <td style={{ ...td, color: T.muted }}>{x.horario ? `${x.horario.entrada} a ${x.horario.salida}` : "Sin horario"}</td>
                      <td style={td}>{x.entrada || "—"}</td><td style={td}>{x.salida || "—"}</td><td style={td}>{x.horas ? fmtHoras(x.horas) : "—"}</td>
                      <td style={{ ...td, fontWeight: 700, color: color[x.estatus] }}>{x.estatus}{x.tarde ? ` (${x.tarde} min)` : ""}{x.estatus === "Retardo" && x.sinSalida ? ", sin salida" : ""}</td>
                      <td style={{ ...td, color: T.muted, whiteSpace: "normal", minWidth: 110 }}>{nota(x) || "—"}</td>
                      <td style={td} className="noprint"><button className="actbtn" onClick={() => setEditar(x)} style={{ ...sx.actbtn, fontSize: 11.5, padding: "5px 10px", background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Corregir</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ fontSize: 12, color: T.muted, marginTop: 10, lineHeight: 1.6 }}>Retardo: más de {TOLERANCIA_MIN} minutos después de su horario. Las horas van de la entrada a la salida, sin descontar la comida. "No checó" no siempre es falta: puede ser descanso, permiso o vacaciones, y solo aparece los días en que su lugar usó el checador.</div>
        </>
      )}
      {editar && <Corregir x={editar} sx={sx} T={T} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); cargar(); }} />}
    </>
  );
}

function Corregir({ x, sx, T, onCerrar, onListo }) {
  const [v, setV] = useState({ entrada: x.entrada, salida: x.salida, motivo: "" });
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const guardar = async (e) => {
    e.preventDefault(); setOcupado(true); setError("");
    try { await llamar("PUT", "/api/asistencia/checada", { sucursal: x.sucursal, fecha: x.fecha, empleado: x.empleado, ...v }); onListo(); } catch (err) { setError(err.message); setOcupado(false); }
  };
  const lab = { fontSize: 12, color: T.muted, display: "block" };
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,20,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 }} onClick={onCerrar}>
      <form onSubmit={guardar} role="dialog" aria-modal="true" aria-label="Corregir asistencia" onClick={(e) => e.stopPropagation()} style={{ background: T.card, borderRadius: 14, padding: 22, width: 420, maxWidth: "100%", boxSizing: "border-box", display: "grid", gap: 14, maxHeight: "90vh", overflowY: "auto" }}>
        <div><div style={{ fontWeight: 700, fontSize: 15 }}>{x.empleado}</div><div style={{ fontSize: 12.5, color: T.muted }}>{x.sucursal} · {fechaDDMMAAAA(x.fecha)}</div></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {[["entrada", "Entrada"], ["salida", "Salida"]].map(([k, t]) => <label key={k} style={lab}>{t}<HoraInput value={v[k]} onChange={(h) => setV((p) => ({ ...p, [k]: h }))} style={{ ...sx.sel, marginTop: 4 }} /></label>)}
        </div>
        <label style={lab}>Motivo de la corrección<input required maxLength={200} className="sel" value={v.motivo} onChange={(e) => setV({ ...v, motivo: e.target.value })} style={{ ...sx.sel, marginTop: 4 }} /></label>
        {x.correcciones.length > 0 && <div style={{ fontSize: 12, color: T.muted, lineHeight: 1.6 }}><strong style={{ color: T.ink }}>Correcciones anteriores</strong>{x.correcciones.map((c) => <div key={c.en}>{new Date(c.en).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })} · {c.por}: de {c.antes.entrada || "—"} a {c.antes.salida || "—"}, cambió a {c.despues.entrada || "—"} a {c.despues.salida || "—"} ({c.motivo})</div>)}</div>}
        {error && <div role="alert" style={{ fontSize: 12.5, color: T.bad }}>{error}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><button type="button" className="actbtn" onClick={onCerrar} style={{ ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` }}>Cancelar</button><button type="submit" className="actbtn" disabled={ocupado} style={{ ...sx.actbtn, background: T.brand }}>{ocupado ? "Guardando…" : "Guardar corrección"}</button></div>
      </form>
    </div>
  );
}

function Equipos({ sx, T }) {
  const [equipos, setEquipos] = useState(null);
  const [lugares, setLugares] = useState([]);
  const [nuevo, setNuevo] = useState({ lugar: PRUEBA, nombre: "" });
  const [codigo, setCodigo] = useState(null);
  const [error, setError] = useState("");
  const cargar = useCallback(async () => { try { setEquipos(await llamar("GET", "/api/asistencia/equipos")); } catch (e) { setError(e.message); } }, []);
  useEffect(() => { cargar(); const i = setInterval(cargar, 10000); return () => clearInterval(i); }, [cargar]);
  useEffect(() => { apiFetch("/api/lists/sucursalesAI").then((r) => r.json()).then((d) => setLugares(Array.isArray(d) ? d : [])).catch(() => {}); }, []);
  const hacer = async (fn) => { setError(""); try { await fn(); } catch (e) { setError(e.message); } await cargar(); };
  const agregar = (e) => { e.preventDefault(); hacer(async () => { const r = await llamar("POST", "/api/asistencia/equipos", nuevo); setCodigo({ id: r.equipo.id, codigo: r.codigo, lugar: r.equipo.lugar }); setNuevo({ ...nuevo, nombre: "" }); }); };
  const cuando = (iso) => (iso ? new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  const listo = codigo && equipos?.find((e) => e.id === codigo.id)?.vinculado && !equipos.find((e) => e.id === codigo.id).esperandoCodigo;
  const b = { ...sx.actbtn, background: T.card, color: T.ink, border: `1px solid ${T.line}` };
  return (
    <>
      <div style={sx.h1row}><h1 style={sx.h1}>Equipos</h1></div>
      <form onSubmit={agregar} style={{ ...sx.repCard, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 16 }}>
        <label style={{ fontSize: 12, color: T.muted }}>Lugar<select className="sel" value={nuevo.lugar} onChange={(e) => setNuevo({ ...nuevo, lugar: e.target.value })} style={{ ...sx.sel, marginTop: 4, width: 220 }}>{[PRUEBA, "Oficina", "Almacén", "Producción", ...lugares].map((l) => <option key={l}>{l}</option>)}</select></label>
        <label style={{ fontSize: 12, color: T.muted }}>Nombre del equipo (opcional)<input className="sel" maxLength={60} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="Ej. Celular de la entrada" style={{ ...sx.sel, marginTop: 4, width: 240 }} /></label>
        <button type="submit" className="actbtn" style={{ ...sx.actbtn, background: T.brand, padding: "12px 18px" }}>Agregar equipo</button>
      </form>
      {error && <div role="alert" style={{ color: T.bad, fontSize: 13, marginBottom: 12 }}>{error}</div>}
      {codigo && (
        <div role="status" style={{ ...sx.repCard, marginBottom: 16, borderColor: T.brand }}>
          {listo ? <div style={{ fontSize: 14, fontWeight: 700, color: T.ok }}>El equipo de {codigo.lugar} ya quedó conectado.</div> : (
            <>
              <div style={{ fontSize: 13.5 }}>En el equipo de <strong>{codigo.lugar}</strong> abre <strong>{window.location.origin}/checador</strong> y escribe este código:</div>
              <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 5, margin: "10px 0" }}>{codigo.codigo}</div>
              <div style={{ fontSize: 12.5, color: T.muted }}>Vence en 15 minutos y sirve una sola vez.</div>
            </>
          )}
          <button className="actbtn" onClick={() => setCodigo(null)} style={{ ...b, marginTop: 12 }}>Cerrar</button>
        </div>
      )}
      {!equipos ? !error && <div style={sx.empty}>Cargando…</div> : equipos.length === 0 ? <div style={sx.empty}>Todavía no hay equipos. Agrega el primero; con "Prueba" puedes ensayar sin afectar la asistencia real.</div> : (
        <div style={{ ...sx.repCard, padding: "4px 18px" }}>
          {[...equipos].sort((x, y) => x.lugar.localeCompare(y.lugar, "es")).map((e, i) => (
            <div key={e.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "13px 0", borderTop: i ? `1px solid ${T.lineSoft}` : "none" }}>
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>{e.lugar} · {e.nombre}</div><div style={{ fontSize: 12.5, color: e.vinculado ? T.muted : T.warn }}>{e.vinculado ? `Conectado · último uso ${cuando(e.ultimoUso)}` : e.esperandoCodigo ? "Esperando que se escriba el código" : "Sin conectar: el código venció"}</div></div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="actbtn" onClick={() => hacer(async () => { const r = await llamar("POST", `/api/asistencia/equipos/${e.id}/codigo`); setCodigo({ id: e.id, codigo: r.codigo, lugar: e.lugar }); })} style={b}>Código nuevo</button>
                <button className="actbtn" onClick={() => window.confirm(`¿Desconectar el equipo de ${e.lugar}? Dejará de servir para checar. Lo ya registrado se conserva.`) && hacer(() => llamar("DELETE", `/api/asistencia/equipos/${e.id}`))} style={{ ...b, color: T.bad }}>Desconectar</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
