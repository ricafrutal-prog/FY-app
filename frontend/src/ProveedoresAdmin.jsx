import { useState } from "react";
import { usePersistedCollection } from "./hooks/persistence.js";
import { getUsername } from "./auth";
import { clabeValida } from "./ClientesAdmin.jsx";

// Administración › Proveedores: nombre, días de crédito que da el proveedor y su número de cuenta. Colección "proveedores".
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", brand: "#0F6E66", bad: "#D6453F" };
const DUENOS = new Set(["administrador_ricardo", "administrador_ramiro", "administrador_carlos", "administrador_mateo"]);
const campo = { padding: "7px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 12.5, fontFamily: "inherit", background: "#fff", boxSizing: "border-box", width: "100%", minWidth: 0 };
const btn = (peligro, lleno) => ({ border: lleno ? "none" : `1px solid ${peligro ? C.bad : C.line}`, background: lleno ? C.brand : "#fff", color: lleno ? "#fff" : peligro ? C.bad : C.ink, fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" });
const Campo = ({ label, children }) => <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>{label}</div>{children}</div>;
const vacio = { nombre: "", diasCredito: "", cuenta: "" };

export default function ProveedoresAdmin() {
  const [proveedores, setProveedores, listos] = usePersistedCollection("proveedores");
  const [form, setForm] = useState(null); // null | { id?, nombre, diasCredito, cuenta }
  const [busca, setBusca] = useState("");
  const puedeBorrar = DUENOS.has(getUsername());
  const cuentaOk = (v) => !v || (/^\d{8,18}$/.test(v) && (v.length !== 18 || clabeValida(v)));
  const guardar = () => {
    const nombre = form.nombre.trim().replace(/\s+/g, " ").toUpperCase();
    if (!nombre) { window.alert("Pon el nombre del proveedor."); return; }
    if (proveedores.some((p) => p.id !== form.id && p.nombre.toUpperCase() === nombre)) { window.alert("Ya hay un proveedor con ese nombre."); return; }
    if (!cuentaOk(form.cuenta)) { window.alert(form.cuenta.length === 18 ? "La CLABE no es válida (el dígito verificador no coincide). Revísala." : "El número de cuenta debe tener entre 8 y 18 dígitos, solo números."); return; }
    const datos = { nombre, diasCredito: form.diasCredito === "" ? "" : Number(form.diasCredito), cuenta: form.cuenta };
    if (form.id) setProveedores((p) => p.map((x) => (x.id === form.id ? { ...x, ...datos, editadoPor: getUsername() } : x)));
    else setProveedores((p) => [...p, { id: `prv-${Date.now()}`, ...datos, creadoEn: new Date().toISOString(), creadoPor: getUsername() }]);
    setForm(null);
  };
  const quitar = (p) => { if (window.confirm(`¿Eliminar a ${p.nombre}?`)) setProveedores((x) => x.filter((y) => y.id !== p.id)); };
  const q = busca.trim().toLowerCase();
  const lista = [...proveedores].filter((p) => !q || p.nombre.toLowerCase().includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", margin: "0 0 16px" }}>
        <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: 0, color: C.ink }}>Proveedores</h1>
        {!form && <button onClick={() => setForm({ ...vacio })} style={btn(false, true)}>+ Proveedor</button>}
      </div>
      {form && (
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 16px", marginBottom: 14, display: "grid", gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.ink }}>{form.id ? "Editar proveedor" : "Nuevo proveedor"}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <Campo label="Nombre del proveedor"><input value={form.nombre} onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value.toUpperCase().slice(0, 80) }))} style={campo} /></Campo>
            <Campo label="Días de crédito que da"><input value={form.diasCredito} onChange={(e) => setForm((p) => ({ ...p, diasCredito: e.target.value.replace(/\D/g, "").slice(0, 3) }))} inputMode="numeric" placeholder="Ej. 15 (0 = contado)" style={campo} /></Campo>
            <Campo label="Número de cuenta"><input value={form.cuenta} onChange={(e) => setForm((p) => ({ ...p, cuenta: e.target.value.replace(/\D/g, "").slice(0, 18) }))} inputMode="numeric" placeholder="Cuenta o CLABE de 18 dígitos" style={{ ...campo, ...(form.cuenta.length >= 8 && !cuentaOk(form.cuenta) ? { borderColor: C.bad } : {}) }} /></Campo>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => setForm(null)} style={btn(false)}>Cancelar</button>
            <button onClick={guardar} style={btn(false, true)}>Guardar</button>
          </div>
        </div>
      )}
      <div style={{ marginBottom: 12 }}><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar proveedor…" style={{ ...campo, width: 260 }} /></div>
      {!listos && <div style={{ fontSize: 13, color: C.muted }}>Cargando…</div>}
      {listos && lista.length === 0 && <div style={{ background: "#fff", border: `1px dashed ${C.line}`, borderRadius: 12, padding: 18, fontSize: 13, color: C.muted, textAlign: "center" }}>{proveedores.length ? "Ningún proveedor coincide." : 'Todavía no hay proveedores. Usa "+ Proveedor".'}</div>}
      <div style={{ display: "grid", gap: 8 }}>
        {lista.map((p) => (
          <div key={p.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>{p.nombre}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                {p.diasCredito !== "" && p.diasCredito != null ? (Number(p.diasCredito) === 0 ? "Contado" : `Crédito ${p.diasCredito} días`) : "Sin días de crédito"}
                {p.cuenta ? ` · ${p.cuenta.length === 18 ? "CLABE" : "cuenta"} ${p.cuenta}` : " · sin número de cuenta"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setForm({ ...vacio, ...p, diasCredito: p.diasCredito === "" || p.diasCredito == null ? "" : String(p.diasCredito), cuenta: p.cuenta || "" })} style={btn(false)}>Editar</button>
              {puedeBorrar && <button onClick={() => quitar(p)} style={btn(true)}>Eliminar</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
