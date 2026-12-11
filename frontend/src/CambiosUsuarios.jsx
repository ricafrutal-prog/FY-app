import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "./auth";

// Bitácora: qué cambios hicieron los usuarios. Por defecto los últimos 7 días;
// se puede ampliar a 30 días, todo el historial o un rango de fechas.
const PAGINA = 100;
const COLOR = { crear: ["#E4F4EA", "#1F7A45", "Creó"], editar: ["#E8EEFB", "#2C5BB5", "Editó"], borrar: ["#FBE7E5", "#B3342F", "Eliminó"] };

const isoMx = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Monterrey" }).format(d);
const haceDias = (n) => isoMx(new Date(Date.now() - n * 86400000));
const fechaHora = (iso) => {
  try { return new Date(iso).toLocaleString("es-MX", { timeZone: "America/Monterrey", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return "—"; }
};

export default function CambiosUsuarios() {
  const [rango, setRango] = useState("7");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [usuario, setUsuario] = useState("");
  const [q, setQ] = useState("");
  const [qAplicada, setQAplicada] = useState("");
  const [filas, setFilas] = useState([]);
  const [total, setTotal] = useState(0);
  const [usuarios, setUsuarios] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  const params = useCallback((offset) => {
    const p = new URLSearchParams({ limit: String(PAGINA), offset: String(offset) });
    if (rango === "hoy") p.set("desde", haceDias(0));
    else if (rango === "7") p.set("desde", haceDias(7));
    else if (rango === "30") p.set("desde", haceDias(30));
    else if (rango === "rango") { if (desde) p.set("desde", desde); if (hasta) p.set("hasta", hasta); }
    if (usuario) p.set("usuario", usuario);
    if (qAplicada) p.set("q", qAplicada);
    return p;
  }, [rango, desde, hasta, usuario, qAplicada]);

  const cargar = useCallback(async (mas) => {
    setCargando(true);
    try {
      const res = await apiFetch(`/api/admin/bitacora?${params(mas ? filas.length : 0)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo cargar");
      setFilas((prev) => (mas ? [...prev, ...data.filas] : data.filas));
      setTotal(data.total);
      setUsuarios(data.usuarios || []);
      setError("");
    } catch (e) { setError(e.message || "No se pudo cargar"); }
    finally { setCargando(false); }
  }, [params, filas.length]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(false); }, [rango, desde, hasta, usuario, qAplicada]);

  const sel = { border: "1px solid #E6E3DB", borderRadius: 8, padding: "6px 8px", fontSize: 12.5, fontFamily: "inherit", background: "#fff" };
  const chip = (id, txt) => (
    <button key={id} onClick={() => setRango(id)} style={{ ...sel, cursor: "pointer", fontWeight: 600, background: rango === id ? "#0F6E66" : "#fff", color: rango === id ? "#fff" : "#16161B", borderColor: rango === id ? "#0F6E66" : "#E6E3DB" }}>{txt}</button>
  );

  return (
    <div style={{ padding: "12px 16px 16px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 8 }}>
        {chip("hoy", "Hoy")}{chip("7", "Últimos 7 días")}{chip("30", "30 días")}{chip("todo", "Todo el historial")}{chip("rango", "Fechas…")}
        {rango === "rango" && (<>
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} style={sel} />
          <span style={{ fontSize: 12, color: "#8C8C97" }}>a</span>
          <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} style={sel} />
        </>)}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 10 }}>
        <select value={usuario} onChange={(e) => setUsuario(e.target.value)} style={sel}>
          <option value="">Todos los usuarios</option>
          {usuarios.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setQAplicada(q); }} placeholder="Buscar (cliente, folio, sucursal…) y Enter" style={{ ...sel, flex: 1, minWidth: 220 }} />
        <span style={{ fontSize: 12, color: "#8C8C97" }}>{total} cambio{total === 1 ? "" : "s"}</span>
      </div>

      {error && <div style={{ fontSize: 12.5, color: "#D6453F", background: "#FBE7E5", borderRadius: 8, padding: "8px 10px", marginBottom: 8 }}>{error}</div>}
      {!error && !cargando && filas.length === 0 && <div style={{ padding: 28, textAlign: "center", fontSize: 13, color: "#8C8C97" }}>No hay cambios registrados en este periodo. Los cambios se registran desde que se activó esta función; antes solo hay un historial aproximado de 30 días.</div>}

      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <tbody>
          {filas.map((f) => {
            const [bg, fg, txt] = COLOR[f.accion] || COLOR.editar;
            return (
              <tr key={f.id} style={{ borderTop: "1px solid #F0EEE8", verticalAlign: "top" }}>
                <td style={{ padding: "8px 8px 8px 0", fontSize: 11.5, color: "#8C8C97", whiteSpace: "nowrap" }}>{fechaHora(f.ts)}</td>
                <td style={{ padding: "8px", fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap" }}>{f.usuario}</td>
                <td style={{ padding: "8px" }}><span style={{ background: bg, color: fg, fontSize: 11, fontWeight: 700, borderRadius: 6, padding: "2px 7px" }}>{txt}</span></td>
                <td style={{ padding: "8px", fontSize: 12, color: "#55555F", whiteSpace: "nowrap" }}>{f.modulo}</td>
                <td style={{ padding: "8px 0 8px 8px", fontSize: 12.5, color: "#16161B", wordBreak: "break-word" }}>{f.resumen}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {cargando && <div style={{ padding: 14, textAlign: "center", fontSize: 12.5, color: "#8C8C97" }}>Cargando…</div>}
      {!cargando && filas.length < total && (
        <div style={{ textAlign: "center", paddingTop: 10 }}>
          <button onClick={() => cargar(true)} style={{ ...sel, cursor: "pointer", fontWeight: 600 }}>Cargar más</button>
        </div>
      )}
    </div>
  );
}
