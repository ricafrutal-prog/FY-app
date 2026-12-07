import { useEffect, useState } from "react";
import { apiFetch } from "./auth";

// Configuración de cuenta › Categorías de Tesorería: las opciones que salen en los selectores
// Área general, Centro de costo, Categoría y Responsable de la captura. Niveles alto y medio.
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", paper: "#F1F3F2", brand: "#0F6E66", bad: "#D6453F" };
const campo = { padding: "7px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 12.5, fontFamily: "inherit", background: "#fff", boxSizing: "border-box", width: 220, minWidth: 0 };
const btn = { border: "none", background: C.brand, color: "#fff", fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" };

const LISTAS = [
  { lista: "categorias_tesoreria", titulo: "Áreas generales", ejemplo: "Ej. Oficina, Sucursal, Almacén" },
  { lista: "subcategorias_tesoreria", titulo: "Centros de costo", ejemplo: "Ej. Puentes, Escobedo Lineal" },
  { lista: "detalles_tesoreria", titulo: "Categorías", ejemplo: "Ej. Nómina, Compras, Mantenimiento" },
  { lista: "conceptos_nomina_tesoreria", titulo: "Conceptos de NÓMINA", ejemplo: "Ej. Semanal, Adelanto, Aguinaldo" },
  { lista: "conceptos_servicio_tesoreria", titulo: "Conceptos de SERVICIO", ejemplo: "Ej. Agua, Luz, Internet, Teléfono" },
  { lista: "nombres_tesoreria", titulo: "Responsables", ejemplo: "Ej. Elías, Proveedor X" },
];

function Lista({ lista, titulo, ejemplo, nota }) {
  const [items, setItems] = useState(null);
  const [nuevo, setNuevo] = useState("");
  useEffect(() => {
    apiFetch(`/api/lists/${lista}`).then((r) => r.json()).then((d) => setItems(Array.isArray(d) ? d : [])).catch(() => setItems([]));
  }, [lista]);
  const guardar = async (arr) => {
    try {
      const r = await apiFetch(`/api/lists/${lista}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(arr) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "No se pudo guardar");
      setItems(arr);
      return true;
    } catch (e) { window.alert(e.message); return false; }
  };
  const agregar = async () => {
    const n = nuevo.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!n) return;
    if ((items || []).some((x) => x.toLowerCase() === n.toLowerCase())) { window.alert("Ya está en la lista."); return; }
    if (await guardar([...(items || []), n])) setNuevo("");
  };
  const quitar = async (n) => {
    if (!window.confirm(`¿Quitar "${n}"? Lo ya capturado con ese valor se conserva.`)) return;
    await guardar((items || []).filter((x) => x !== n));
  };
  return (
    <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", marginBottom: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: nota ? 2 : 8 }}>{titulo}</div>
      {nota && <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 8 }}>{nota}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") agregar(); }} placeholder={ejemplo} maxLength={40} style={campo} />
        <button onClick={agregar} disabled={!nuevo.trim() || items === null} style={{ ...btn, opacity: nuevo.trim() ? 1 : 0.5 }}>Agregar</button>
      </div>
      {items === null ? <div style={{ fontSize: 12, color: C.muted }}>Cargando…</div> : items.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>Todavía no hay opciones.</div> : (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {items.map((n) => (
            <span key={n} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: C.paper, border: `1px solid ${C.line}`, borderRadius: 99, padding: "4px 6px 4px 12px", fontSize: 12.5, color: C.ink }}>
              {n}
              <button onClick={() => quitar(n)} title={`Quitar ${n}`} aria-label={`Quitar ${n}`} style={{ background: "none", border: "none", color: C.bad, fontSize: 16, lineHeight: 1, cursor: "pointer", padding: "0 4px" }}>×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// Estados de los movimientos (se eligen en la captura, entre Concepto e Ingreso). Cada uno lleva un color:
// el número de folio del movimiento se pinta de ese color.
// Selector de color normal del navegador (cualquier color).
function SelectorColor({ color, onChange, titulo, ancho = 32, alto = 32, redondo }) {
  return (
    <input
      type="color"
      value={color}
      onChange={(e) => onChange(e.target.value)}
      title={titulo}
      aria-label={titulo}
      style={{ width: ancho, height: alto, padding: redondo ? 0 : 2, border: redondo ? "none" : `1px solid ${C.line}`, borderRadius: redondo ? 99 : 8, background: redondo ? "none" : "#fff", cursor: "pointer", flexShrink: 0 }}
    />
  );
}

function ListaEstados() {
  const [items, setItems] = useState(null); // [{ nombre, color }]
  const [nuevo, setNuevo] = useState("");
  const [color, setColor] = useState("#2E9E5B");
  useEffect(() => {
    apiFetch("/api/lists/estados_tesoreria").then((r) => r.json()).then((d) => setItems(Array.isArray(d) ? d.filter((x) => x && x.nombre) : [])).catch(() => setItems([]));
  }, []);
  const guardar = async (arr) => {
    try {
      const r = await apiFetch("/api/lists/estados_tesoreria", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(arr) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || "No se pudo guardar");
      setItems(arr);
      return true;
    } catch (e) { window.alert(e.message); return false; }
  };
  const agregar = async () => {
    const n = nuevo.trim().replace(/\s+/g, " ").slice(0, 30);
    if (!n) return;
    if ((items || []).some((x) => x.nombre.toLowerCase() === n.toLowerCase())) { window.alert("Ya está en la lista."); return; }
    if (await guardar([...(items || []), { nombre: n, color }])) setNuevo("");
  };
  const quitar = async (n) => {
    if (!window.confirm(`¿Quitar el estado "${n}"? Los movimientos que ya lo tienen conservan el nombre, pero pierden el color.`)) return;
    await guardar((items || []).filter((x) => x.nombre !== n));
  };
  const cambiarColor = (n, c) => guardar((items || []).map((x) => (x.nombre === n ? { ...x, color: c } : x)));
  return (
    <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", marginBottom: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 8 }}>Estados</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
        <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") agregar(); }} placeholder="Ej. Pendiente, Pagado, Revisado" maxLength={30} style={campo} />
        <SelectorColor color={color} onChange={setColor} titulo="Color del estado" ancho={38} alto={32} />
        <button onClick={agregar} disabled={!nuevo.trim() || items === null} style={{ ...btn, opacity: nuevo.trim() ? 1 : 0.5 }}>Agregar</button>
      </div>
      {items === null ? <div style={{ fontSize: 12, color: C.muted }}>Cargando…</div> : items.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>Todavía no hay opciones.</div> : (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {items.map((e) => (
            <span key={e.nombre} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: C.paper, border: `1px solid ${C.line}`, borderRadius: 99, padding: "4px 6px 4px 8px", fontSize: 12.5, color: C.ink }}>
              <SelectorColor color={e.color || "#6B7280"} onChange={(c) => cambiarColor(e.nombre, c)} titulo={`Cambiar color de ${e.nombre}`} ancho={20} alto={20} redondo />
              {e.nombre}
              <button onClick={() => quitar(e.nombre)} title={`Quitar ${e.nombre}`} aria-label={`Quitar ${e.nombre}`} style={{ background: "none", border: "none", color: C.bad, fontSize: 16, lineHeight: 1, cursor: "pointer", padding: "0 4px" }}>×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CategoriasTesoreria() {
  return (
    <div>
      <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: "0 0 4px", color: C.ink }}>Categorías de Tesorería</h1>
      <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 16 }}>Las opciones que aparecen al capturar en Tesorería: Área general, Centro de costo, Categoría y Responsable.</div>
      {LISTAS.map((l) => <Lista key={l.lista} {...l} />)}
      <ListaEstados />
    </div>
  );
}
