import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "./auth";
import CamaraRostro, { VentanaRostro } from "./CamaraRostro.jsx";

// Rostro y PIN de cada persona, dentro de Administración › Alta de personal.
const C = { ink: "#16161B", muted: "#6B6B76", line: "#E6E3DB", brand: "#0F6E66", bad: "#D6453F", ok: "#1E7B43", warn: "#8A5A00" };
const btn = (lleno, peligro) => ({ border: lleno ? "none" : `1px solid ${C.line}`, background: lleno ? C.brand : "#fff", color: lleno ? "#fff" : peligro ? C.bad : C.ink, fontSize: 12, fontWeight: 600, padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" });
const campo = { width: "100%", boxSizing: "border-box", padding: "11px 12px", borderRadius: 9, border: `1px solid ${C.line}`, fontSize: 18, letterSpacing: 6, fontFamily: "inherit", background: "#fff", color: C.ink, marginTop: 4 };

async function llamar(metodo, url, cuerpo) {
  const r = await apiFetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error || "No se pudo completar la acción");
  return d;
}
export const guardarRostro = (sucursal, nombre, descriptores) => llamar("POST", "/api/rostro/registrar", { sucursal, nombre, descriptores });
export const autorizarRostro = (sucursal, nombre) => llamar("POST", "/api/rostro/autorizar", { sucursal, nombre });

// Quién tiene rostro o PIN: { "sucursal|nombre": { rostro, repetir, pin, autorizado } }
export function useRostros() {
  const [mapa, setMapa] = useState(null);
  const recargar = useCallback(async () => {
    try { setMapa(Object.fromEntries((await llamar("GET", "/api/rostro/estado")).map((r) => [`${r.sucursal}|${r.nombre}`, r]))); } catch { setMapa((m) => m || {}); }
  }, []);
  useEffect(() => { recargar(); }, [recargar]);
  return [mapa, recargar];
}

// En el formulario de alta: el rostro es obligatorio y se toma en ese momento. Al tomarlo se revisa que sirva y
// que no esté ya registrado con otro nombre. `valor`: null | descriptores
export function RostroAlta({ valor, onChange, nombre }) {
  const [abierta, setAbierta] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const cerrar = () => { setAbierta(false); setError(""); };
  const tomar = async (descriptores) => {
    setOcupado(true);
    try { await llamar("POST", "/api/rostro/validar", { descriptores }); onChange(descriptores); cerrar(); } catch (e) { setError(e.message); }
    setOcupado(false);
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: "#41414C", marginRight: 4 }}>Rostro para checar</span>
      {valor && <span style={{ fontSize: 12.5, fontWeight: 600, color: C.ok }}>Rostro listo</span>}
      <button type="button" onClick={() => setAbierta(true)} style={btn(!valor)}>{valor ? "Repetir" : "Registrar rostro"}</button>
      {abierta && (
        <VentanaRostro titulo={nombre.trim() || "Registrar rostro"} onCerrar={cerrar}>
          {ocupado ? <div style={{ textAlign: "center", padding: 40, fontWeight: 600 }}>Revisando…</div>
            : error ? (
              <div style={{ textAlign: "center" }}>
                <div role="alert" style={{ background: "#FBE7E5", color: "#A32D27", borderRadius: 10, padding: "14px 16px", fontSize: 14, fontWeight: 600, marginBottom: 14 }}>{error}</div>
                <button type="button" onClick={() => setError("")} style={btn(true)}>Intentar de nuevo</button>
              </div>
            ) : <CamaraRostro modo="registrar" onCancelar={cerrar} onListo={tomar} />}
        </VentanaRostro>
      )}
    </div>
  );
}

// En la lista del personal: estado y acciones de una persona.
export function RostroPersona({ persona, estado, cargando, recargar }) {
  const [ventana, setVentana] = useState(null); // camara | opciones | pin
  const [pin, setPin] = useState({ a: "", b: "" });
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const e = estado || {}, { sucursal, nombre } = persona;
  if (cargando) return null;
  const cerrar = () => { setVentana(null); setError(""); setPin({ a: "", b: "" }); };
  const hacer = async (fn) => {
    setOcupado(true); setError("");
    try { await fn(); await recargar(); cerrar(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };
  const quitar = (que) => { if (window.confirm(que === "rostro" ? `¿Borrar el rostro de ${nombre}? No podrá checar con su cara hasta registrarla de nuevo.` : `¿Quitar el PIN de ${nombre}?`)) hacer(() => llamar("DELETE", "/api/rostro/registro", { sucursal, nombre, que })); };
  const pinListo = pin.a.length === 6 && pin.a === pin.b;
  const texto = e.rostro ? "Rostro registrado" : e.repetir ? "Hay que repetir su rostro" : e.autorizado ? "Pendiente de registrar en su checador" : "Sin rostro";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontSize: 11.5, fontWeight: 600, color: e.rostro ? C.ok : C.warn }}>{texto}{e.pin ? " · con PIN" : ""}</span>
      {!e.rostro && <button type="button" onClick={() => setVentana("camara")} style={btn(true)}>Registrar rostro</button>}
      <button type="button" onClick={() => setVentana("opciones")} aria-label={`Más opciones de ${nombre}`} style={btn(false)}>Opciones</button>
      {ventana && (
        <VentanaRostro titulo={nombre} onCerrar={cerrar} ancho={ventana === "camara" ? 480 : 380}>
          {error && <div role="alert" style={{ background: "#FBE7E5", color: "#A32D27", borderRadius: 10, padding: "12px 14px", fontSize: 13.5, fontWeight: 600, marginBottom: 12 }}>{error}</div>}
          {ventana === "camara" && (ocupado ? <div style={{ textAlign: "center", padding: 40, fontWeight: 600 }}>Guardando…</div>
            : error ? <div style={{ textAlign: "center" }}><button type="button" onClick={() => setError("")} style={btn(true)}>Intentar de nuevo</button></div>
            : <CamaraRostro modo="registrar" onCancelar={cerrar} onListo={(d) => hacer(() => guardarRostro(sucursal, nombre, d))} />)}
          {ventana === "opciones" && (
            <div style={{ display: "grid", gap: 8 }}>
              <button type="button" onClick={() => { setError(""); setVentana("camara"); }} style={{ ...btn(!e.rostro), padding: "11px 14px", fontSize: 13.5 }}>{e.rostro ? "Repetir rostro" : "Registrar rostro"}</button>
              <button type="button" disabled={ocupado} onClick={() => hacer(() => autorizarRostro(sucursal, nombre))} style={{ ...btn(false), padding: "11px 14px", fontSize: 13.5 }}>Autorizar que lo registre en su checador (24 horas)</button>
              <button type="button" onClick={() => { setError(""); setVentana("pin"); }} style={{ ...btn(false), padding: "11px 14px", fontSize: 13.5 }}>{e.pin ? "Cambiar PIN" : "Poner PIN"}</button>
              {(e.rostro || e.repetir) && <button type="button" disabled={ocupado} onClick={() => quitar("rostro")} style={{ ...btn(false, true), padding: "11px 14px", fontSize: 13.5 }}>Borrar rostro</button>}
              {e.pin && <button type="button" disabled={ocupado} onClick={() => quitar("pin")} style={{ ...btn(false, true), padding: "11px 14px", fontSize: 13.5 }}>Quitar PIN</button>}
            </div>
          )}
          {ventana === "pin" && (
            <form onSubmit={(ev) => { ev.preventDefault(); if (pinListo) hacer(() => llamar("POST", "/api/rostro/pin", { sucursal, nombre, pin: pin.a })); }} style={{ display: "grid", gap: 12 }}>
              {[["a", "PIN de 6 números"], ["b", "Repite el PIN"]].map(([k, t]) => <label key={k} style={{ fontSize: 12.5, color: C.muted }}>{t}<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin[k]} onChange={(ev) => setPin({ ...pin, [k]: ev.target.value.replace(/\D/g, "") })} style={campo} /></label>)}
              {pin.b.length === 6 && !pinListo && <div style={{ fontSize: 12.5, color: C.bad }}>Los PIN no coinciden.</div>}
              <button type="submit" disabled={!pinListo || ocupado} style={{ ...btn(true), padding: "11px 14px", fontSize: 13.5, opacity: pinListo && !ocupado ? 1 : 0.5 }}>Guardar PIN</button>
            </form>
          )}
        </VentanaRostro>
      )}
    </span>
  );
}
