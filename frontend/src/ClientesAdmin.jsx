import { useEffect, useState } from "react";
import { usePersistedCollection } from "./hooks/persistence.js";
import { apiFetch, getUsername } from "./auth";
import { TIPOS_CXC } from "./cxcUtil";

// Administración › Clientes: los clientes de Control financiero › Cuentas por cobrar (franquicias, sucursales propias,
// empleados…), con sus días de crédito y su CLABE o número de cuenta. Colección "cxc_clientes".
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", paper: "#F1F3F2", brand: "#0F6E66", bad: "#D6453F", warn: "#B7791F" };
const DUENOS = new Set(["administrador_ricardo", "administrador_ramiro", "administrador_carlos", "administrador_mateo"]);
const campo = { padding: "7px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 12.5, fontFamily: "inherit", background: "#fff", boxSizing: "border-box", width: "100%", minWidth: 0 };
const btn = (peligro, lleno) => ({ border: lleno ? "none" : `1px solid ${peligro ? C.bad : C.line}`, background: lleno ? C.brand : "#fff", color: lleno ? "#fff" : peligro ? C.bad : C.ink, fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" });
const Campo = ({ label, children }) => <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>{label}</div>{children}</div>;
const BANCOS = ["BBVA", "Santander", "Banorte", "HSBC", "Banamex", "Scotiabank", "Inbursa", "Banregio", "BanBajío", "Afirme", "Banco Azteca"];

// Dígito verificador de una CLABE (18 dígitos): pesos 3-7-1 repetidos.
export function clabeValida(c) {
  const s = String(c || "");
  if (!/^\d{18}$/.test(s)) return false;
  const pesos = [3, 7, 1];
  const suma = s.slice(0, 17).split("").reduce((t, d, i) => t + ((Number(d) * pesos[i % 3]) % 10), 0);
  return (10 - (suma % 10)) % 10 === Number(s[17]);
}
const vacio = { nombre: "", propietario: "", rfc: "", tipo: "", diasCredito: "", banco: "", cuenta: "", celular: "", correo: "", sucursalVentas: "", regaliaPct: "", rentaMensual: "" };
const limpiaNum = (v) => { const t = String(v).replace(/[^0-9.]/g, ""); const [e, ...r] = t.split("."); return r.length ? `${e}.${r.join("").slice(0, 2)}` : e; };

export default function ClientesAdmin() {
  const [clientes, setClientes, listos] = usePersistedCollection("cxc_clientes");
  const [docs] = usePersistedCollection("cxc_documentos");
  const [form, setForm] = useState(null); // null | { id?, ...campos }
  const [busca, setBusca] = useState("");
  const puedeBorrar = DUENOS.has(getUsername());
  // Nombres de sucursal tal como salen en Ventas de sucursales (para vincular al cliente y calcular sus regalías).
  const [sucursalesVentas, setSucursalesVentas] = useState([]);
  useEffect(() => {
    const hoy = new Date(), ini = new Date(hoy.getFullYear() - 1, hoy.getMonth(), 1);
    const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    apiFetch(`/api/ventas-sucursales?desde=${f(ini)}&hasta=${f(hoy)}`).then((r) => r.json()).then((d) => setSucursalesVentas([...new Set((d.filas || []).filter((x) => x.tipo === "franquicias" || /san\s*miguel/i.test(x.sucursal)).map((x) => x.sucursal))].sort((a, b) => a.localeCompare(b, "es")))).catch(() => {});
  }, []);
  const tiene = (id) => docs.some((m) => (m.documentos || []).some((d) => d.clienteId === id));
  const rfcOk = (v) => !v || /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(v);
  const cuentaOk = (v) => !v || (/^\d{8,18}$/.test(v) && (v.length !== 18 || clabeValida(v)));
  const guardar = () => {
    const nombre = form.nombre.trim().toUpperCase();
    if (!nombre || !form.tipo) { window.alert("Pon el nombre y el tipo del cliente."); return; }
    if (clientes.some((c) => c.id !== form.id && c.nombre.toUpperCase() === nombre)) { window.alert("Ya hay un cliente con ese nombre."); return; }
    if (!cuentaOk(form.cuenta)) { window.alert(form.cuenta.length === 18 ? "La CLABE no es válida (el dígito verificador no coincide). Revísala." : "La CLABE tiene 18 dígitos; un número de cuenta, entre 8 y 18. Solo números."); return; }
    const rfc = form.rfc.trim().toUpperCase();
    if (!rfcOk(rfc)) { window.alert("El RFC no tiene el formato correcto (12 caracteres si es empresa, 13 si es persona). Revísalo o déjalo vacío."); return; }
    const datos = { nombre, propietario: form.propietario.trim().replace(/\s+/g, " ").toUpperCase(), rfc, tipo: form.tipo, diasCredito: form.diasCredito === "" ? "" : Number(form.diasCredito), banco: form.banco.trim(), cuenta: form.cuenta, celular: form.celular.trim(), correo: form.correo.trim(), sucursalVentas: form.sucursalVentas.trim(), regaliaPct: form.regaliaPct === "" ? "" : Number(form.regaliaPct), rentaMensual: form.rentaMensual === "" ? "" : Number(form.rentaMensual) };
    if (form.id) setClientes((p) => p.map((c) => (c.id === form.id ? { ...c, ...datos, editadoPor: getUsername() } : c)));
    else setClientes((p) => [...p, { id: `cxc-${Date.now()}`, ...datos, creadoEn: new Date().toISOString(), creadoPor: getUsername() }]);
    setForm(null);
  };
  const quitar = (c) => {
    if (tiene(c.id)) { window.alert("Este cliente tiene documentos en Cuentas por cobrar. Elimínalos primero para poder quitarlo."); return; }
    if (window.confirm(`¿Eliminar a ${c.nombre}?`)) setClientes((p) => p.filter((x) => x.id !== c.id));
  };
  const q = busca.trim().toLowerCase();
  const lista = [...clientes].filter((c) => !q || `${c.nombre} ${c.tipo} ${c.banco || ""} ${c.propietario || ""} ${c.rfc || ""}`.toLowerCase().includes(q)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", margin: "0 0 4px" }}>
        <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: 0, color: C.ink }}>Clientes</h1>
        {!form && <button onClick={() => setForm({ ...vacio })} style={btn(false, true)}>+ Cliente</button>}
      </div>
      <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 16 }}>Los clientes de Cuentas por cobrar, con sus días de crédito y su cuenta bancaria.</div>
      {form && (
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 16px", marginBottom: 14, display: "grid", gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: C.ink }}>{form.id ? "Editar cliente" : "Nuevo cliente"}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <Campo label="Nombre"><input value={form.nombre} onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value.toUpperCase().slice(0, 80) }))} placeholder="Ej. FRANQUICIA PATIO LINCOLN 1" style={campo} /></Campo>
            <Campo label="Propietario (dueño del negocio, opcional)"><input value={form.propietario} onChange={(e) => setForm((p) => ({ ...p, propietario: e.target.value.toUpperCase().slice(0, 80) }))} placeholder="Ej. MAURICIO GARZA" style={campo} /></Campo>
            <Campo label="Tipo"><select value={form.tipo} onChange={(e) => setForm((p) => ({ ...p, tipo: e.target.value }))} style={campo}><option value="">Selecciona</option>{TIPOS_CXC.map((t) => <option key={t} value={t}>{t}</option>)}</select></Campo>
            <Campo label="Días de crédito para pagar"><input value={form.diasCredito} onChange={(e) => setForm((p) => ({ ...p, diasCredito: e.target.value.replace(/\D/g, "").slice(0, 3) }))} inputMode="numeric" placeholder="Ej. 20 (0 = contado)" style={campo} /></Campo>
            <Campo label="Banco"><input list="cli-bancos" value={form.banco} onChange={(e) => setForm((p) => ({ ...p, banco: e.target.value.slice(0, 40) }))} placeholder="Ej. BBVA" style={campo} /><datalist id="cli-bancos">{BANCOS.map((b) => <option key={b} value={b} />)}</datalist></Campo>
            <Campo label="CLABE interbancaria o número de cuenta"><input value={form.cuenta} onChange={(e) => setForm((p) => ({ ...p, cuenta: e.target.value.replace(/\D/g, "").slice(0, 18) }))} inputMode="numeric" placeholder="18 dígitos de la CLABE" style={{ ...campo, ...(form.cuenta && !cuentaOk(form.cuenta) && form.cuenta.length >= 8 ? { borderColor: C.bad } : {}) }} /></Campo>
            <Campo label="RFC de quien paga (opcional)"><input value={form.rfc} onChange={(e) => setForm((p) => ({ ...p, rfc: e.target.value.toUpperCase().replace(/[^A-ZÑ&0-9]/g, "").slice(0, 13) }))} placeholder="Con RFC o cuenta basta para identificar sus pagos" style={{ ...campo, ...(form.rfc && !rfcOk(form.rfc) && form.rfc.length >= 12 ? { borderColor: C.bad } : {}) }} /></Campo>
            <Campo label="% de regalías sobre la venta del mes"><input value={form.regaliaPct} onChange={(e) => setForm((p) => ({ ...p, regaliaPct: limpiaNum(e.target.value).slice(0, 5) }))} inputMode="decimal" placeholder="Ej. 7.5 (vacío = no paga)" style={campo} /></Campo>
            <Campo label="Sucursal en Ventas de sucursales"><input list="cli-suc-ventas" value={form.sucursalVentas} onChange={(e) => setForm((p) => ({ ...p, sucursalVentas: e.target.value.slice(0, 80) }))} placeholder="De ahí sale su venta del mes" style={campo} /><datalist id="cli-suc-ventas">{sucursalesVentas.map((n) => <option key={n} value={n} />)}</datalist></Campo>
            <Campo label="Renta mensual (opcional)"><input value={form.rentaMensual} onChange={(e) => setForm((p) => ({ ...p, rentaMensual: limpiaNum(e.target.value) }))} inputMode="decimal" placeholder="$0.00 (vacío = no paga)" style={campo} /></Campo>
            <Campo label="Celular (opcional)"><input value={form.celular} onChange={(e) => setForm((p) => ({ ...p, celular: e.target.value.slice(0, 20) }))} style={campo} /></Campo>
            <Campo label="Correo (opcional)"><input value={form.correo} onChange={(e) => setForm((p) => ({ ...p, correo: e.target.value.slice(0, 80) }))} style={campo} /></Campo>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => setForm(null)} style={btn(false)}>Cancelar</button>
            <button onClick={guardar} style={btn(false, true)}>Guardar</button>
          </div>
        </div>
      )}
      <div style={{ marginBottom: 12 }}><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente…" style={{ ...campo, width: 260 }} /></div>
      {!listos && <div style={{ fontSize: 13, color: C.muted }}>Cargando…</div>}
      {listos && lista.length === 0 && <div style={{ background: "#fff", border: `1px dashed ${C.line}`, borderRadius: 12, padding: 18, fontSize: 13, color: C.muted, textAlign: "center" }}>{clientes.length ? "Ningún cliente coincide." : 'Todavía no hay clientes. Usa "+ Cliente".'}</div>}
      <div style={{ display: "grid", gap: 8 }}>
        {lista.map((c) => (
          <div key={c.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>{c.nombre} <span style={{ fontSize: 11, color: C.muted, fontWeight: 500 }}>· {c.tipo || "sin tipo"}{c.propietario ? ` · propietario ${c.propietario}` : ""}</span></div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                {c.diasCredito !== "" && c.diasCredito != null ? `Crédito ${c.diasCredito} días` : "Sin días de crédito"}
                {c.cuenta ? ` · ${c.banco ? `${c.banco} ` : ""}${c.cuenta.length === 18 ? "CLABE" : "cuenta"} ${c.cuenta}` : " · sin cuenta bancaria"}{c.rfc ? ` · RFC ${c.rfc}` : ""}
                {c.regaliaPct ? ` · regalías ${c.regaliaPct}%` : ""}{c.rentaMensual ? ` · renta ${Number(c.rentaMensual).toLocaleString("es-MX", { style: "currency", currency: "MXN" })}` : ""}
                {c.celular || c.correo ? ` · ${[c.celular, c.correo].filter(Boolean).join(" · ")}` : ""}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setForm({ ...vacio, ...c, propietario: c.propietario || "", rfc: c.rfc || "", diasCredito: c.diasCredito === "" || c.diasCredito == null ? "" : String(c.diasCredito), cuenta: c.cuenta || "", banco: c.banco || "", sucursalVentas: c.sucursalVentas || "", regaliaPct: c.regaliaPct === "" || c.regaliaPct == null ? "" : String(c.regaliaPct), rentaMensual: c.rentaMensual === "" || c.rentaMensual == null ? "" : String(c.rentaMensual) })} style={btn(false)}>Editar</button>
              {puedeBorrar && <button onClick={() => quitar(c)} style={btn(true)}>Eliminar</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
