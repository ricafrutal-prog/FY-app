import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { usePersistedCollection } from "./hooks/persistence.js";
import { getUsername } from "./auth";
import { adivinarMapeoVentas, filasAVentas, separarNuevasVentas, normTxt, idDocVentas, mesDeFecha, totalVentas } from "./ventasAlmacenUtil";

// Control financiero › Ventas de almacén. Se sube el reporte del sistema actual; de aquí se alimenta Cuentas por cobrar.
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", brand: "#0F6E66", bad: "#D6453F", warn: "#B7791F", ok: "#1B7F4C", soft: "#F4F2EC" };
const DUENOS = new Set(["administrador_ricardo", "administrador_ramiro", "administrador_carlos", "administrador_mateo"]);
const campo = { padding: "7px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 12.5, fontFamily: "inherit", background: "#fff", boxSizing: "border-box", width: "100%", minWidth: 0 };
const btn = (peligro, lleno, off) => ({ border: lleno ? "none" : `1px solid ${peligro ? C.bad : C.line}`, background: lleno ? (off ? C.line : C.brand) : "#fff", color: lleno ? (off ? C.muted : "#fff") : peligro ? C.bad : C.ink, fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: off ? "not-allowed" : "pointer", fontFamily: "inherit" });
const card = { background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 16px" };
const Campo = ({ label, children }) => <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>{label}</div>{children}</div>;
const money = (n) => (Number(n) || 0).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const fechaCorta = (iso) => { const [y, m, d] = String(iso).split("-"); return `${d}/${m}/${y}`; };
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const nombreMes = (mes) => { const [y, m] = mes.split("-"); return `${MESES[Number(m) - 1]} ${y}`; };

function Importar({ existentes, onImportar, onCancelar, esCliente }) {
  const [archivo, setArchivo] = useState("");
  const [hojas, setHojas] = useState(null);
  const [hoja, setHoja] = useState("");
  const [mapeo, setMapeo] = useState(null);
  const [error, setError] = useState("");
  const filas = hojas && hoja ? hojas[hoja] || [] : [];
  const leer = async (file) => {
    setError("");
    try {
      const buf = await file.arrayBuffer();
      let wb;
      if (/\.(csv|txt)$/i.test(file.name)) {
        let txt = new TextDecoder("utf-8").decode(buf);
        if (txt.includes("�")) txt = new TextDecoder("windows-1252").decode(buf);
        wb = XLSX.read(txt, { type: "string", raw: true });
      } else wb = XLSX.read(buf, { type: "array" });
      const h = {};
      for (const n of wb.SheetNames) h[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" });
      const primera = wb.SheetNames.find((n) => (h[n] || []).length) || wb.SheetNames[0];
      if (!primera || !(h[primera] || []).length) { setError("El archivo no tiene datos."); return; }
      let elegida = null, mp = null;
      for (const n of [primera, ...wb.SheetNames.filter((x) => x !== primera)]) {
        const g = adivinarMapeoVentas(h[n] || []);
        if (g.hdr >= 0 && g.fecha >= 0 && g.folio >= 0 && g.total >= 0) { elegida = n; mp = g; break; }
      }
      if (!mp) { setMapeo(null); setError("No encontré las columnas FECHA, FOLIO y TOTAL en el archivo. Revisa que el primer renglón tenga esos encabezados."); return; }
      setArchivo(file.name); setHojas(h); setHoja(elegida); setMapeo(mp);
    } catch (e) { setError("No se pudo leer el archivo. Usa un Excel (.xlsx, .xls) o un CSV."); }
  };
  const res = useMemo(() => (mapeo ? filasAVentas(filas, mapeo) : { ventas: [], descartadas: 0 }), [filas, mapeo]);
  const { nuevas, repetidas } = useMemo(() => separarNuevasVentas(res.ventas, existentes), [res, existentes]);
  const sinCliente = useMemo(() => [...new Set(nuevas.filter((v) => v.cliente && !esCliente(v.cliente)).map((v) => v.cliente))].sort(), [nuevas, esCliente]);
  const fechas = nuevas.map((v) => v.fecha).sort();
  const porMes = useMemo(() => { const c = {}; nuevas.forEach((v) => { const m = mesDeFecha(v.fecha); c[m] = (c[m] || 0) + 1; }); return Object.entries(c).sort(); }, [nuevas]);
  const listo = !!mapeo && nuevas.length > 0;
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ ...card, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Importar reporte de ventas de almacén</div>
        <div style={{ fontSize: 12, color: C.muted }}>Sube el reporte de ventas de almacén (Excel o CSV). La plataforma reconoce las columnas sola (FECHA, FOLIO, NOMBRE DEL AGENTE, TOTAL, CANCELADO, TIPO). Si ya importaste esas ventas, no se duplican.</div>
        <input type="file" accept=".xlsx,.xls,.csv,.txt" onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f) leer(f); }} />
        {error && <div style={{ color: C.bad, fontSize: 12.5 }}>{error}</div>}
      </div>
      {mapeo && (
        <>
          <div style={{ ...card, display: "grid", gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Resultado</div>
            <div style={{ fontSize: 13 }}><strong>{nuevas.length}</strong> ventas nuevas{fechas.length ? ` (del ${fechaCorta(fechas[0])} al ${fechaCorta(fechas[fechas.length - 1])})` : ""} · total <strong>{money(totalVentas(nuevas))}</strong></div>
            <div style={{ fontSize: 12, color: C.muted }}>{repetidas.length} ya estaban cargadas · {res.descartadas} renglones ignorados (sin fecha o sin importe, como totales y encabezados).</div>
            {sinCliente.length > 0 && <div style={{ fontSize: 12, color: C.warn }}>{sinCliente.length} cliente{sinCliente.length === 1 ? "" : "s"} no están registrados en Administración › Clientes y no podrán pasar a Cuentas por cobrar hasta registrarlos: {sinCliente.slice(0, 12).join(", ")}{sinCliente.length > 12 ? "…" : ""}</div>}
            {porMes.length > 0 && <div style={{ fontSize: 12, color: C.muted }}>Por mes: {porMes.map(([m, n]) => `${nombreMes(m)} (${n})`).join(" · ")}</div>}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={onCancelar} style={btn(false)}>Cancelar</button>
            <button disabled={!listo} onClick={() => onImportar(nuevas)} style={btn(false, true, !listo)}>Importar {nuevas.length} ventas</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function VentasAlmacen({ onCerrarSesion, AccountMenu, sx }) {
  const [docs, setDocs, listos] = usePersistedCollection("ventas_almacen");
  const [clientes, , clientesListos] = usePersistedCollection("cxc_clientes");
  const [vista, setVista] = useState("lista");
  const [mes, setMes] = useState("");
  const [busca, setBusca] = useState("");
  const [seccion, setSeccion] = useState("ventas"); // "ventas" (empleado, franquicia, venta al público) | "propias" (sucursales propias)
  const puedeBorrar = DUENOS.has(getUsername());
  const mapaClientes = useMemo(() => new Set(clientes.map((c) => normTxt(c.nombre))), [clientes]);
  const esCliente = (n) => mapaClientes.has(normTxt(n));
  const todas = useMemo(() => docs.flatMap((d) => (d.ventas || []).map((v) => ({ ...v, mes: d.mes }))), [docs]);
  const esPropia = (v) => (v.tipo || "") === "SUCURSAL PROPIA";
  const deSeccion = useMemo(() => todas.filter((v) => (seccion === "propias" ? esPropia(v) : !esPropia(v))), [todas, seccion]);
  const meses = useMemo(() => [...new Set(docs.map((d) => d.mes))].sort().reverse(), [docs]);
  const mesAct = mes || meses[0] || "";
  const q = normTxt(busca);
  const lista = deSeccion.filter((v) => v.mes === mesAct && (!q || normTxt(v.cliente).includes(q) || normTxt(v.folio).includes(q))).sort((a, b) => (b.fecha > a.fecha ? 1 : b.fecha < a.fecha ? -1 : (a.ord || 0) - (b.ord || 0)));
  const delMes = deSeccion.filter((v) => v.mes === mesAct);
  const sinCli = delMes.filter((v) => !v.cancelada && !esCliente(v.cliente)).length;
  const importar = (nuevas) => {
    const ts = Date.now(), quien = getUsername(), ahora = new Date().toISOString();
    const porMes = {};
    nuevas.forEach((v, i) => { (porMes[mesDeFecha(v.fecha)] ||= []).push({ ...v, id: `vta-${ts}-${i}`, importadoEn: ahora, importadoPor: quien }); });
    setDocs((prev) => {
      let sig = [...prev];
      for (const [m, vs] of Object.entries(porMes)) {
        const id = idDocVentas(m);
        if (sig.some((d) => d.id === id)) sig = sig.map((d) => (d.id === id ? { ...d, ventas: [...(d.ventas || []), ...vs] } : d));
        else sig.push({ id, mes: m, ventas: vs });
      }
      return sig;
    });
    setMes(Object.keys(porMes).sort().reverse()[0] || mes);
    setVista("lista");
  };
  const quitar = (v) => {
    if (!window.confirm(`¿Eliminar la venta ${v.folio || ""} de ${v.cliente || "(sin cliente)"} por ${money(v.total)}?`)) return;
    setDocs((prev) => prev.map((d) => (d.mes === v.mes ? { ...d, ventas: (d.ventas || []).filter((x) => x.id !== v.id) } : d)));
  };
  const subtitulo = vista === "importar" ? "Importar reporte" : seccion === "propias" ? "Sucursales propias" : "Ventas";
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <header style={sx.header} className="noprint">
        <div>
          <div style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 15 }}>Ventas de almacén</div>
          <div style={{ fontSize: 11, color: C.muted, letterSpacing: "0.04em", textTransform: "uppercase" }}>{subtitulo}</div>
        </div>
        <AccountMenu onCerrarSesion={onCerrarSesion} />
      </header>
      <main style={sx.main}>
        {vista === "importar" && <button onClick={() => setVista("lista")} style={sx.back}>‹ Ventas de almacén</button>}
        <div style={sx.h1row}>
          <h1 style={sx.h1}>{vista === "importar" ? "Importar reporte" : "Ventas de almacén"}</h1>
          {vista === "lista" && <button onClick={() => setVista("importar")} className="actbtn" style={{ ...sx.actbtn, background: C.brand }}>Importar reporte</button>}
        </div>
      {!listos || !clientesListos ? <div style={{ fontSize: 13, color: C.muted }}>Cargando…</div> : vista === "importar" ? (
        <Importar existentes={todas} onImportar={importar} onCancelar={() => setVista("lista")} esCliente={esCliente} />
      ) : meses.length === 0 ? (
        <div style={{ ...card, borderStyle: "dashed", fontSize: 13, color: C.muted, textAlign: "center" }}>Todavía no hay ventas. Usa "Importar reporte" con el archivo de tu sistema actual.</div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 6 }}>
            {[["ventas", "Ventas"], ["propias", "Sucursales propias"]].map(([k, t]) => (
              <button key={k} onClick={() => setSeccion(k)} style={{ ...btn(false, seccion === k), padding: "7px 18px", fontSize: 12.5 }}>{t}</button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
            <Campo label="Mes"><select value={mesAct} onChange={(e) => setMes(e.target.value)} style={{ ...campo, width: 180 }}>{meses.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}</select></Campo>
            <Campo label="Buscar"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente o folio…" style={{ ...campo, width: 240 }} /></Campo>
          </div>
          <div style={{ ...card, display: "flex", gap: 28, flexWrap: "wrap" }}>
            <div><div style={{ fontSize: 11, color: C.muted }}>{seccion === "propias" ? "Ventas de sucursales propias del mes" : "Ventas del mes"}</div><div style={{ fontSize: 20, fontWeight: 700 }}>{money(totalVentas(delMes))}</div></div>
            <div><div style={{ fontSize: 11, color: C.muted }}>Notas / facturas</div><div style={{ fontSize: 20, fontWeight: 700 }}>{delMes.filter((v) => !v.cancelada).length}</div></div>
            {sinCli > 0 && <div><div style={{ fontSize: 11, color: C.muted }}>Sin cliente registrado</div><div style={{ fontSize: 20, fontWeight: 700, color: C.warn }}>{sinCli}</div></div>}
          </div>
          <div style={{ ...card, padding: 0, overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 12.5 }}>
              <thead><tr style={{ textAlign: "left", color: C.muted, fontSize: 11 }}>
                {["Fecha", "Folio", "Cliente", ...(seccion === "ventas" ? ["Tipo"] : []), "Total", "Estado", ""].map((h, i) => <th key={i} style={{ padding: "9px 12px", fontWeight: 700, textAlign: h === "Total" ? "right" : "left" }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {lista.map((v) => (
                  <tr key={v.id} style={{ borderTop: `1px solid ${C.soft}`, opacity: v.cancelada ? 0.5 : 1 }}>
                    <td style={{ padding: "8px 12px", whiteSpace: "nowrap" }}>{fechaCorta(v.fecha)}</td>
                    <td style={{ padding: "8px 12px" }}>{v.folio || "—"}</td>
                    <td style={{ padding: "8px 12px" }}>{v.cliente || "—"}{!v.cancelada && !esCliente(v.cliente) && <span style={{ marginLeft: 8, fontSize: 10.5, color: C.warn, fontWeight: 700 }}>SIN CLIENTE REGISTRADO</span>}</td>
                    {seccion === "ventas" && <td style={{ padding: "8px 12px", color: C.muted, fontSize: 11.5 }}>{v.tipo || ""}</td>}
                    <td style={{ padding: "8px 12px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(v.total)}</td>
                    <td style={{ padding: "8px 12px", color: v.cancelada ? C.bad : C.muted }}>{v.estado || ""}</td>
                    <td style={{ padding: "8px 12px", textAlign: "right" }}>{puedeBorrar && <button onClick={() => quitar(v)} style={{ ...btn(true), padding: "3px 10px" }}>Eliminar</button>}</td>
                  </tr>
                ))}
                {lista.length === 0 && <tr><td colSpan={7} style={{ padding: 16, textAlign: "center", color: C.muted }}>Ninguna venta coincide.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </main>
    </div>
  );
}
