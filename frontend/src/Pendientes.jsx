import { useCallback, useEffect, useState } from "react";
import { Plus, Bell, Trash2, ChevronLeft, BellOff, Check, Sun, Reply } from "lucide-react";
import { apiFetch, getUsername } from "./auth";
const bonito = (u) => String(u || "").replace(/_/g, " ");

// Pendientes: notas personales en hilos. Cada hilo tiene un título y mensajes con fecha; cualquier
// mensaje se puede dejar como recordatorio diario (todos los días o solo algunos). Cada persona de
// oficina ve únicamente lo suyo. La campana de arriba avisa los recordatorios del día.
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", lineSoft: "#F0EEE8", paper: "#F1F3F2", brand: "#0F6E66", brandSoft: "#E4F0EE", bad: "#D6453F", warn: "#B07A12" };
const DIAS = [["L", 1, "Lunes"], ["M", 2, "Martes"], ["X", 3, "Miércoles"], ["J", 4, "Jueves"], ["V", 5, "Viernes"], ["S", 6, "Sábado"], ["D", 0, "Domingo"]];
const NOMBRE_DIA = { 0: "domingos", 1: "lunes", 2: "martes", 3: "miércoles", 4: "jueves", 5: "viernes", 6: "sábados" };
export const textoDias = (dias) => {
  if (!dias || !dias.length) return "todos los días";
  const orden = [1, 2, 3, 4, 5, 6, 0].filter((d) => dias.includes(d));
  const n = orden.map((d) => NOMBRE_DIA[d]);
  return n.length === 1 ? `los ${n[0]}` : `los ${n.slice(0, -1).join(", ")} y ${n[n.length - 1]}`;
};
const fechaHora = (iso) => { try { return new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return iso; } };
const contarComentarios = (lista) => (lista || []).reduce((n, m) => n + 1 + contarComentarios(m.respuestas), 0);
const tituloDe = (h) => h.titulo || (h.mensajes[0]?.texto || "Sin título").slice(0, 70);

const campo = { padding: "10px 12px", borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 13.5, fontFamily: "inherit", outline: "none", width: "100%", boxSizing: "border-box", background: "#fff" };
const boton = (fondo, color = "#fff", borde) => ({ border: borde || "none", background: fondo, color, fontSize: 12.5, fontWeight: 600, padding: "8px 16px", borderRadius: 9, cursor: "pointer", fontFamily: "inherit" });

// Casilla "convertir en recordatorio diario" con días y hora.
function OpcionRecordatorio({ valor, onChange }) {
  const activo = !!valor;
  const dias = valor?.dias || [];
  const alternarDia = (d) => onChange({ ...valor, dias: dias.includes(d) ? dias.filter((x) => x !== d) : [...dias, d] });
  return (
    <div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", color: C.ink }}>
        <input type="checkbox" checked={activo} onChange={(e) => onChange(e.target.checked ? { dias: [], hora: "" } : null)} style={{ width: 16, height: 16, accentColor: C.brand }} />
        <Bell size={14} color={C.brand} /> Hacer de este comentario un recordatorio diario
      </label>
      {activo && (
        <div style={{ marginTop: 10, padding: "12px 14px", background: C.paper, borderRadius: 10, border: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 6 }}>¿Qué días? (sin elegir ninguno = todos los días)</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {DIAS.map(([l, n, nombre]) => (
              <button key={n} type="button" title={nombre} onClick={() => alternarDia(n)} style={{ width: 34, height: 34, borderRadius: 99, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", border: `1px solid ${dias.includes(n) ? C.brand : C.line}`, background: dias.includes(n) ? C.brand : "#fff", color: dias.includes(n) ? "#fff" : C.ink }}>{l}</button>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
            <span style={{ fontSize: 11.5, color: C.muted }}>Hora (opcional)</span>
            <input type="time" value={valor.hora || ""} onChange={(e) => onChange({ ...valor, hora: e.target.value })} style={{ ...campo, width: 120, padding: "6px 8px" }} />
          </div>
          <div style={{ fontSize: 11.5, color: C.muted, marginTop: 8 }}>Te va a recordar {textoDias(dias)}{valor.hora ? ` a las ${valor.hora}` : ""} en la campana, hasta que lo quites.</div>
        </div>
      )}
    </div>
  );
}

export default function Pendientes({ onIrAProcesos }) {
  const [hilos, setHilos] = useState(null);
  const [abierto, setAbierto] = useState(null); // id del hilo abierto
  const [error, setError] = useState("");
  const [nuevo, setNuevo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [vista, setVista] = useState("todos"); // "todos" | "midia"

  const cargar = useCallback(async () => {
    try {
      const r = await apiFetch("/api/notas");
      const d = await r.json().catch(() => null);
      if (r.ok && Array.isArray(d)) setHilos(d); else setError("No se pudieron cargar tus pendientes");
    } catch { setError("No se pudieron cargar tus pendientes"); }
  }, []);
  const [personas, setPersonas] = useState([]);
  useEffect(() => {
    cargar();
    apiFetch("/api/notas/personas").then((r) => r.json()).then((d) => setPersonas(Array.isArray(d) ? d : [])).catch(() => {});
    const t = setInterval(cargar, 15000); // quien asignó ve las actualizaciones de la otra persona
    return () => clearInterval(t);
  }, [cargar]);

  const llamar = async (url, metodo, cuerpo) => {
    setError(""); setGuardando(true);
    try {
      const r = await apiFetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
      const d = r.status === 204 ? null : await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error || "No se pudo guardar");
      return d;
    } catch (e) { setError(e.message); return undefined; } finally { setGuardando(false); }
  };
  const reemplazar = (h) => setHilos((p) => (p.some((x) => x.id === h.id) ? p.map((x) => (x.id === h.id ? h : x)) : [h, ...p]));

  const hilo = hilos && abierto ? hilos.find((h) => h.id === abierto) : null;
  if (!hilos) return <div style={{ fontSize: 13, color: C.muted }}>{error || "Cargando…"}</div>;

  if (hilo) {
    return (
      <VistaHilo
        hilo={hilo} error={error} guardando={guardando} soloLectura={hilo.owner !== getUsername()}
        onVolver={() => { setAbierto(null); setError(""); }}
        onAgregar={async (texto, recordatorio) => { const d = await llamar(`/api/notas/${hilo.id}/mensajes`, "POST", { texto, recordatorio }); if (!d) return false; if (d.derivado) reemplazar(d.hilo); else reemplazar(d); return true; }}
        onAbrirOrigen={() => { setAbierto(hilo.derivadoId); setError(""); }}
        onIrAProcesos={onIrAProcesos}
        onReabrir={async () => { const h = await llamar(`/api/notas/${hilo.id}`, "PUT", { reabrir: true }); if (h) reemplazar(h); }}
        onTitulo={async (titulo) => { const h = await llamar(`/api/notas/${hilo.id}`, "PUT", { titulo }); if (h) reemplazar(h); }}
        miDia={!!hilo.miDia}
        onMiDia={async () => { const h = await llamar(`/api/notas/${hilo.id}`, "PUT", { miDia: !hilo.miDia }); if (h) reemplazar(h); }}
        onResponder={async (mid, texto) => { const h = await llamar(`/api/notas/${hilo.id}/mensajes/${mid}/respuestas`, "POST", { texto }); if (!h) return false; reemplazar(h); return true; }}
        onHecho={async (mid, hecho) => { const h = await llamar(`/api/notas/${hilo.id}/mensajes/${mid}`, "PUT", { hecho }); if (h) reemplazar(h); }}
        onEliminarMensaje={async (mid, texto) => { if (!window.confirm(`¿Eliminar solo este comentario?\n\n“${texto.length > 120 ? `${texto.slice(0, 120)}…` : texto}”\n\nEl resto del pendiente se queda. No se puede deshacer.`)) return; const h = await llamar(`/api/notas/${hilo.id}/mensajes/${mid}`, "DELETE"); if (h) reemplazar(h); }}
        onQuitarRec={async () => { const h = await llamar(`/api/notas/${hilo.id}`, "PUT", { quitarRecordatorio: true }); if (h) reemplazar(h); }}
        onEliminar={async () => { if (!window.confirm("¿Eliminar este pendiente con todos sus comentarios? No se puede deshacer.")) return; const r = await llamar(`/api/notas/${hilo.id}`, "DELETE"); if (r !== undefined) { setHilos((p) => p.filter((x) => x.id !== hilo.id)); setAbierto(null); } }}
      />
    );
  }

  const quitarOAgregarMiDia = async (h) => { const r = await llamar(`/api/notas/${h.id}`, "PUT", { miDia: !h.miDia }); if (r) reemplazar(r); };
  const nMiDia = hilos.filter((h) => h.miDia && h.owner === getUsername() && !h.cerrado).length;
  const visibles = vista === "midia" ? hilos.filter((h) => h.miDia && h.owner === getUsername()) : hilos;
  const ordenados = [...visibles].sort((a, b) => (a.cerrado ? 1 : 0) - (b.cerrado ? 1 : 0) || b.actualizadoEn.localeCompare(a.actualizadoEn));
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", margin: 0, color: C.ink }}>Pendientes</h1>
        {!nuevo && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button onClick={() => setVista(vista === "midia" ? "todos" : "midia")} title="Los pendientes en los que te concentras hoy" style={{ ...(vista === "midia" ? boton(C.brandSoft, C.brand, `1px solid ${C.brand}`) : boton("#fff", C.ink, `1px solid ${C.line}`)), display: "inline-flex", alignItems: "center", gap: 6 }}><Sun size={15} /> {vista === "midia" ? "Ver todos los pendientes" : `Mi día${nMiDia ? ` (${nMiDia})` : ""}`}</button>
            <button onClick={() => setNuevo(true)} style={{ ...boton(C.brand), display: "inline-flex", alignItems: "center", gap: 6 }}><Plus size={15} /> Nuevo pendiente</button>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 18 }}>{vista === "midia" ? "Mi día: los pendientes en los que te concentras hoy. Quítalos de aquí cuando termines; siguen guardados en tu lista completa." : "Tus notas personales solo tú las ves y cada pendiente es un hilo al que puedes seguir agregándole comentarios."}</div>
      {error && <div style={{ color: C.bad, fontSize: 12.5, marginBottom: 10 }}>{error}</div>}
      {nuevo && (
        <NuevoHilo
          guardando={guardando} personas={personas}
          onCancelar={() => setNuevo(false)}
          onGuardar={async (texto, titulo, recordatorio, para) => { const h = await llamar("/api/notas", "POST", { texto, titulo, recordatorio, para }); if (h) { reemplazar(h); setNuevo(false); setAbierto(h.id); } }}
        />
      )}
      {ordenados.length === 0 && !nuevo && <div style={{ background: "#fff", border: `1px dashed ${C.line}`, borderRadius: 12, padding: 22, fontSize: 13, color: C.muted, textAlign: "center" }}>{vista === "midia" ? "No has puesto nada en Mi día. En la lista completa, toca el sol de un pendiente para agregarlo aquí." : "Todavía no tienes pendientes. Usa \"Nuevo pendiente\" para crear el primero."}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10, marginTop: nuevo ? 16 : 0 }}>
        {ordenados.map((h) => {
          const ultimo = h.mensajes[h.mensajes.length - 1];
          const esMio = h.owner === getUsername();
          return (
            <div key={h.id} style={{ position: "relative", minWidth: 0 }}>
            {esMio && <button onClick={() => quitarOAgregarMiDia(h)} title={h.miDia ? "Quitar de Mi día" : "Agregar a Mi día"} aria-label={h.miDia ? "Quitar de Mi día" : "Agregar a Mi día"} style={{ position: "absolute", right: 12, bottom: 10, zIndex: 1, display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", borderRadius: 99, padding: "3px 10px", border: `1px solid ${h.miDia ? C.brand : C.line}`, background: h.miDia ? C.brand : "#fff", color: h.miDia ? "#fff" : C.muted }}><Sun size={12} /> {h.miDia ? "En Mi día" : "Mi día"}</button>}
            <button onClick={() => { setAbierto(h.id); setError(""); }} style={{ textAlign: "left", background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 18px", cursor: "pointer", fontFamily: "inherit", display: "block", width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box", overflow: "hidden" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                <div style={{ fontWeight: 700, fontSize: 14, minWidth: 0, overflowWrap: "anywhere", color: h.cerrado ? C.muted : C.ink, textDecoration: h.cerrado ? "line-through" : "none" }}>{tituloDe(h)}</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {h.cerrado && <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700, color: C.muted, background: C.lineSoft || "#F0EEE8", borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}><Check size={11} /> Terminado</span>}
                  {h.owner !== getUsername() && <span style={{ fontSize: 10.5, fontWeight: 700, color: C.warn, background: "#FBF1DC", borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}>Enviado a {bonito(h.owner)}</span>}
                  {h.creador && h.owner === getUsername() && <span style={{ fontSize: 10.5, fontWeight: 700, color: C.warn, background: "#FBF1DC", borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}>Asignado por {bonito(h.creador)}</span>}
                  {h.recordatorio && h.owner === getUsername() && <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700, color: C.brand, background: C.brandSoft, borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}><Bell size={11} /> Recordatorio {textoDias(h.recordatorio.dias)}</span>}
                </div>
              </div>
              <div style={{ fontSize: 12.5, color: C.muted, marginTop: 5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, maxWidth: "100%" }}>{ultimo?.texto}</div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 6, paddingRight: esMio ? 90 : 0 }}>{contarComentarios(h.mensajes)} comentario{contarComentarios(h.mensajes) === 1 ? "" : "s"}{h.mensajes.some((m) => m.hecho) ? ` (${h.mensajes.filter((m) => m.hecho).length} hecho${h.mensajes.filter((m) => m.hecho).length === 1 ? "" : "s"})` : ""} · última actualización {fechaHora(h.actualizadoEn)}</div>
            </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NuevoHilo({ onGuardar, onCancelar, guardando, personas = [] }) {
  const [texto, setTexto] = useState("");
  const [titulo, setTitulo] = useState("");
  const [rec, setRec] = useState(null);
  const [para, setPara] = useState("");
  return (
    <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 18, display: "grid", gap: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>Nuevo pendiente</div>
      <input spellCheck lang="es" autoCorrect="on" autoCapitalize="sentences" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={120} placeholder="Título (opcional; después lo puedes poner o cambiar)" style={campo} />
      <textarea spellCheck lang="es" autoCorrect="on" autoCapitalize="sentences" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={2000} placeholder="Escribe tu pendiente" style={{ ...campo, resize: "vertical" }} />
      {personas.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, color: C.muted }}>Para</span>
          <select value={para} onChange={(e) => setPara(e.target.value)} style={{ ...campo, width: 240, padding: "8px 10px" }}>
            <option value="">Yo (solo yo lo veo)</option>
            {personas.map((p) => <option key={p.username} value={p.username}>{bonito(p.username)}</option>)}
          </select>
          {para && <span style={{ fontSize: 11.5, color: C.muted }}>A {bonito(para)} le aparece en sus Pendientes y tú ves cómo lo va actualizando.</span>}
        </div>
      )}
      <OpcionRecordatorio valor={rec} onChange={setRec} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button onClick={onCancelar} style={boton("#fff", C.ink, `1px solid ${C.line}`)}>Cancelar</button>
        <button onClick={() => texto.trim() && onGuardar(texto, titulo, rec, para)} disabled={!texto.trim() || guardando} style={{ ...boton(C.brand), opacity: texto.trim() && !guardando ? 1 : 0.5 }}>{guardando ? "Guardando…" : "Guardar"}</button>
      </div>
    </div>
  );
}

function VistaHilo({ hilo, error, guardando, soloLectura = false, miDia = false, onMiDia, onResponder, onVolver, onAgregar, onAbrirOrigen, onIrAProcesos, onReabrir, onTitulo, onHecho, onEliminarMensaje, onQuitarRec, onEliminar }) {
  const [texto, setTexto] = useState("");
  const [rec, setRec] = useState(null);
  const [titulo, setTitulo] = useState(hilo.titulo || "");
  useEffect(() => { setTitulo(hilo.titulo || ""); }, [hilo.id, hilo.titulo]);
  const agregar = async () => { if (!texto.trim()) return; if (await onAgregar(texto, rec)) { setTexto(""); setRec(null); } };
  return (
    <div>
      <button onClick={onVolver} style={{ background: "none", border: "none", color: C.brand, fontSize: 12.5, fontWeight: 600, cursor: "pointer", padding: 0, display: "flex", alignItems: "center", gap: 4, marginBottom: 12 }}><ChevronLeft size={14} /> Pendientes</button>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
        <input readOnly={soloLectura} spellCheck lang="es" autoCorrect="on" autoCapitalize="sentences" value={titulo} onChange={(e) => setTitulo(e.target.value)} onBlur={() => titulo.trim() !== (hilo.titulo || "") && onTitulo(titulo)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} maxLength={120} placeholder={tituloDe(hilo)} style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, border: "none", borderBottom: `1px dashed ${C.line}`, outline: "none", background: "transparent", color: hilo.cerrado ? C.muted : C.ink, textDecoration: hilo.cerrado ? "line-through" : "none", flex: 1, minWidth: 220, padding: "2px 0" }} />
        {!soloLectura && <button onClick={onMiDia} title={miDia ? "Quitar de Mi día" : "Agregar a Mi día"} style={{ ...(miDia ? boton(C.brand) : boton("#fff", C.ink, `1px solid ${C.line}`)), display: "inline-flex", alignItems: "center", gap: 5 }}><Sun size={14} /> {miDia ? "En Mi día" : "Agregar a Mi día"}</button>}
        <button onClick={onEliminar} title="Eliminar pendiente" style={{ ...boton("#fff", C.bad, `1px solid ${C.line}`), display: "inline-flex", alignItems: "center", gap: 5 }}><Trash2 size={14} /> Eliminar</button>
      </div>
      <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 16 }}>Creado el {fechaHora(hilo.creadoEn)}{soloLectura ? "" : " · toca el título para ponerle o cambiarle el nombre."}</div>
      {soloLectura && <div style={{ background: "#FBF1DC", color: C.warn, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 16 }}>Se lo mandaste a {bonito(hilo.owner)}. Aquí ves cómo lo va actualizando; él es quien agrega comentarios y lo marca como hecho.</div>}
      {hilo.cerrado && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap", background: "#F0EEE8", border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 14px", marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: C.ink }}><Check size={13} color={C.brand} style={{ verticalAlign: "-2px", marginRight: 6 }} /><strong>Este pendiente terminó{hilo.cerradoEn ? ` el ${fechaHora(hilo.cerradoEn)}` : ""}.</strong>{hilo.procesoId ? " Lo último que escribiste quedó como un proceso diario, en Procesos." : hilo.derivadoId ? " Lo último que escribiste quedó como un recordatorio diario aparte." : ""}</div>
          {!soloLectura && <div style={{ display: "flex", gap: 8 }}>
            {hilo.procesoId && onIrAProcesos && <button onClick={onIrAProcesos} style={{ ...boton("#fff", C.brand, `1px solid ${C.brand}`), display: "inline-flex", alignItems: "center", gap: 5 }}><Check size={13} /> Ver en Procesos</button>}
            {hilo.derivadoId && <button onClick={onAbrirOrigen} style={{ ...boton("#fff", C.brand, `1px solid ${C.brand}`), display: "inline-flex", alignItems: "center", gap: 5 }}><Bell size={13} /> Ver el recordatorio</button>}
            <button onClick={onReabrir} style={boton("#fff", C.ink, `1px solid ${C.line}`)}>Reabrir</button>
          </div>}
        </div>
      )}
      {hilo.origenId && !hilo.cerrado && <div style={{ fontSize: 12, color: C.muted, marginBottom: 14 }}>Salió del pendiente “{hilo.origenTitulo || "anterior"}”, que ya terminó.</div>}
      {!soloLectura && hilo.creador && <div style={{ background: "#FBF1DC", color: C.warn, borderRadius: 10, padding: "10px 14px", fontSize: 12.5, fontWeight: 600, marginBottom: 16 }}>Te lo asignó {bonito(hilo.creador)}, y puede ver cómo lo vas actualizando.</div>}

      {hilo.recordatorio && !soloLectura && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap", background: C.brandSoft, border: `1px solid ${C.brand}`, borderRadius: 10, padding: "10px 14px", marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: C.ink }}><Bell size={13} color={C.brand} style={{ verticalAlign: "-2px", marginRight: 6 }} /><strong>Recordatorio activo:</strong> “{hilo.recordatorio.texto}” — {textoDias(hilo.recordatorio.dias)}{hilo.recordatorio.hora ? ` a las ${hilo.recordatorio.hora}` : ""}.</div>
          <button onClick={onQuitarRec} style={{ ...boton("#fff", C.ink, `1px solid ${C.line}`), display: "inline-flex", alignItems: "center", gap: 5 }}><BellOff size={13} /> Quitar recordatorio</button>
        </div>
      )}

      <div style={{ display: "grid", gap: 10, marginBottom: 18 }}>
        {hilo.mensajes.map((m) => (
          <Comentario key={m.id} m={m} nivel={0} hilo={hilo} soloLectura={soloLectura} puedeBorrar={hilo.mensajes.length > 1} onHecho={onHecho} onEliminarMensaje={onEliminarMensaje} onResponder={onResponder} />
        ))}
      </div>

      {!soloLectura && !hilo.cerrado && <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 16, display: "grid", gap: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>Agregar comentario</div>
        <textarea spellCheck lang="es" autoCorrect="on" autoCapitalize="sentences" value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={2000} placeholder="Escribe cómo va este pendiente…" style={{ ...campo, resize: "vertical" }} />
        <OpcionRecordatorio valor={rec} onChange={setRec} />
        {error && <div style={{ color: C.bad, fontSize: 12.5 }}>{error}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button onClick={agregar} disabled={!texto.trim() || guardando} style={{ ...boton(C.brand), opacity: texto.trim() && !guardando ? 1 : 0.5 }}>{guardando ? "Guardando…" : "Agregar"}</button>
        </div>
      </div>}
    </div>
  );
}

// Un comentario con su hilo de respuestas adentro. Las respuestas pueden tener a su vez más respuestas.
function Comentario({ m, nivel, hilo, soloLectura, puedeBorrar, onHecho, onEliminarMensaje, onResponder }) {
  const [respondiendo, setRespondiendo] = useState(false);
  const [texto, setTexto] = useState("");
  const [colapsado, setColapsado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const respuestas = m.respuestas || [];
  const puedeResponder = !soloLectura && !hilo.cerrado && nivel < 6;
  const enviar = async () => { if (!texto.trim() || enviando) return; setEnviando(true); const ok = await onResponder(m.id, texto); setEnviando(false); if (ok) { setTexto(""); setRespondiendo(false); setColapsado(false); } };
  const borrable = nivel > 0 ? !soloLectura : puedeBorrar && !soloLectura;
  const mensajeBorrar = nivel > 0 && respuestas.length ? `${m.texto}\n\n(También se quitan sus ${contarComentarios(respuestas)} respuestas.)` : m.texto;
  return (
    <div style={nivel > 0 ? { marginLeft: 0 } : undefined}>
      <div style={{ background: nivel > 0 ? C.paper : "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", display: "flex", gap: 12, alignItems: "flex-start" }}>
        <button disabled={soloLectura} onClick={() => onHecho(m.id, !m.hecho)} title={m.hecho ? "Quitar marca de hecho" : "Marcar como hecho"} aria-label={m.hecho ? "Quitar marca de hecho" : "Marcar como hecho"} style={{ width: 22, height: 22, borderRadius: 99, border: `2px solid ${m.hecho ? C.brand : C.muted}`, background: m.hecho ? C.brand : "transparent", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>
          {m.hecho && <Check size={13} color="#fff" strokeWidth={3.5} />}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, color: m.hecho ? C.muted : C.ink, whiteSpace: "pre-wrap", overflowWrap: "anywhere", textDecoration: m.hecho ? "line-through" : "none" }}>{m.texto}</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6, fontSize: 11, color: C.muted }}>
            {m.autor && (hilo.creador || soloLectura) && <span style={{ fontWeight: 700, color: C.ink }}>{bonito(m.autor)}</span>}
            <span>{fechaHora(m.fecha)}</span>
            {m.hecho && m.hechoEn && <span style={{ color: C.brand, fontWeight: 700 }}>Hecho el {fechaHora(m.hechoEn)}</span>}
            {m.recordatorio && <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: C.brand }}><Bell size={11} /> Recordatorio {textoDias(m.recordatorio.dias)}</span>}
            {puedeResponder && <button onClick={() => setRespondiendo((v) => !v)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: C.brand, fontWeight: 700, fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4, fontFamily: "inherit" }}><Reply size={12} /> Responder</button>}
            {respuestas.length > 0 && <button onClick={() => setColapsado((v) => !v)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: C.muted, fontWeight: 700, fontSize: 11, fontFamily: "inherit" }}>{colapsado ? `Ver ${contarComentarios(respuestas)} respuesta${contarComentarios(respuestas) === 1 ? "" : "s"}` : "Ocultar respuestas"}</button>}
          </div>
        </div>
        {borrable && (
          <button onClick={() => onEliminarMensaje(m.id, mensajeBorrar)} title="Eliminar solo este comentario" aria-label="Eliminar solo este comentario" style={{ background: "none", border: "none", cursor: "pointer", padding: 4, lineHeight: 0, flexShrink: 0, opacity: 0.8 }}><Trash2 size={15} color={C.bad} /></button>
        )}
      </div>
      {(respuestas.length > 0 && !colapsado) || respondiendo ? (
        <div style={{ marginLeft: 18, paddingLeft: 14, borderLeft: `2px solid ${C.line}`, marginTop: 8, display: "grid", gap: 8 }}>
          {!colapsado && respuestas.map((r) => (
            <Comentario key={r.id} m={r} nivel={nivel + 1} hilo={hilo} soloLectura={soloLectura} puedeBorrar onHecho={onHecho} onEliminarMensaje={onEliminarMensaje} onResponder={onResponder} />
          ))}
          {respondiendo && (
            <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, display: "grid", gap: 8 }}>
              <textarea spellCheck lang="es" autoCorrect="on" autoCapitalize="sentences" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} maxLength={2000} placeholder="Escribe tu respuesta…" style={{ ...campo, resize: "vertical" }} />
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button onClick={() => { setRespondiendo(false); setTexto(""); }} style={boton("#fff", C.ink, `1px solid ${C.line}`)}>Cancelar</button>
                <button onClick={enviar} disabled={!texto.trim() || enviando} style={{ ...boton(C.brand), opacity: texto.trim() && !enviando ? 1 : 0.5 }}>{enviando ? "Guardando…" : "Responder"}</button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
