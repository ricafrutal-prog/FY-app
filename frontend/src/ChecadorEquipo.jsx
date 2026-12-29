import { useCallback, useEffect, useRef, useState } from "react";
import CamaraRostro from "./CamaraRostro.jsx";

// Pantalla del checador (/checador): lo ÚNICO que ve el celular o la tableta fija de un lugar. No usa cuentas:
// la primera vez se escribe el código que da Registro de asistencia › Equipos y el equipo guarda su propia llave.
const LLAVE = "fy_equipo_checador";
const leerLlave = () => { try { return localStorage.getItem(LLAVE) || ""; } catch { return ""; } };
const guardarLlave = (v) => { try { if (v) localStorage.setItem(LLAVE, v); else localStorage.removeItem(LLAVE); } catch { /* sin almacenamiento */ } };
const C = { fondo: "#101614", panel: "#18211F", linea: "#2C3835", texto: "#F3F6F5", suave: "#A3B0AC", marca: "#2A9D8F", ok: "#5BD18B", okFondo: "#12301F", mal: "#FF9C94", malFondo: "#3A1B19" };
const btn = (lleno) => ({ border: lleno ? "none" : `1px solid ${C.linea}`, background: lleno ? C.marca : "transparent", color: C.texto, fontSize: 16, fontWeight: 600, padding: "13px 22px", borderRadius: 12, cursor: "pointer", fontFamily: "inherit" });
const campo = { width: "100%", boxSizing: "border-box", padding: "14px 16px", borderRadius: 12, border: `1px solid ${C.linea}`, background: C.panel, color: C.texto, fontSize: 18, fontFamily: "inherit" };

async function pedir(metodo, url, cuerpo) {
  let r;
  try { r = await fetch(url, { method: metodo, headers: { "Content-Type": "application/json", "X-Equipo": leerLlave() }, body: cuerpo ? JSON.stringify(cuerpo) : undefined }); }
  catch { throw new Error("No hay conexión a internet. Avísale a tu encargado."); }
  const d = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(d?.error || "No se pudo completar. Inténtalo de nuevo."); e.status = r.status; e.parecido = d?.parecido; throw e; }
  return d;
}

function Reloj() {
  const [t, setT] = useState(new Date());
  useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []);
  return (
    <>
      <div style={{ fontSize: 46, fontWeight: 700, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>{t.toLocaleTimeString("es-MX", { timeZone: "America/Mexico_City", hour: "2-digit", minute: "2-digit", hour12: false })}</div>
      <div style={{ fontSize: 14, color: C.suave }}>{t.toLocaleDateString("es-MX", { timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long" })}</div>
    </>
  );
}

function Vincular({ aviso, onListo }) {
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState(aviso || "");
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e) => {
    e.preventDefault(); setOcupado(true); setError("");
    try { const r = await pedir("POST", "/api/equipo/vincular", { codigo }); guardarLlave(r.llave); onListo(); } catch (err) { setError(err.message); }
    setOcupado(false);
  };
  return (
    <form onSubmit={enviar} style={{ display: "grid", gap: 14, textAlign: "left" }}>
      <h1 style={{ fontSize: 26, margin: 0 }}>Conectar este equipo</h1>
      <p style={{ margin: 0, color: C.suave, fontSize: 15, lineHeight: 1.5 }}>Escribe el código que aparece en Control financiero, en Registro de asistencia › Equipos. Solo se hace una vez.</p>
      <label style={{ fontSize: 14, color: C.suave }}>Código
        <input autoFocus required value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} maxLength={9} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-2345" style={{ ...campo, marginTop: 6, fontSize: 26, letterSpacing: 4, textAlign: "center" }} />
      </label>
      {error && <div role="alert" style={{ background: C.malFondo, color: C.mal, borderRadius: 12, padding: "12px 16px", fontSize: 15 }}>{error}</div>}
      <button type="submit" disabled={ocupado} style={{ ...btn(true), opacity: ocupado ? 0.6 : 1 }}>{ocupado ? "Conectando…" : "Conectar"}</button>
    </form>
  );
}

export default function ChecadorEquipo() {
  const [conectado, setConectado] = useState(!!leerLlave());
  const [aviso, setAviso] = useState("");
  const [estado, setEstado] = useState(null);
  const [vista, setVista] = useState("camara"); // camara | reposo | pin | registrar | tomaRegistro | resultado
  const [res, setRes] = useState(null); // { ok, titulo, texto, pase }
  const [ciclo, setCiclo] = useState(0);
  const [pin, setPin] = useState({ quien: "", pin: "" });
  const [registro, setRegistro] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  // Para agregarlo a la pantalla de inicio con su propio nombre e ícono, y que abra directo aquí.
  useEffect(() => {
    document.title = "Checador";
    const poner = (tag, datos) => { const e = document.createElement(tag); Object.entries(datos).forEach(([k, v]) => e.setAttribute(k, v)); document.head.appendChild(e); };
    document.querySelectorAll('link[rel="manifest"], link[rel="apple-touch-icon"]').forEach((e) => e.remove());
    poner("link", { rel: "manifest", href: "/checador.webmanifest" });
    poner("link", { rel: "apple-touch-icon", href: "/assets/checador-192.png" });
    poner("meta", { name: "apple-mobile-web-app-title", content: "Checador" });
    poner("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    poner("meta", { name: "theme-color", content: C.fondo });
  }, []);
  const pos = useRef(null), abiertaDesde = useRef(Date.now());

  const alSalir = useCallback((e) => {
    if (e.status !== 401) return false;
    guardarLlave(""); setEstado(null); setAviso("Este equipo fue desconectado. Pide un código nuevo para volver a conectarlo."); setConectado(false);
    return true;
  }, []);
  const cargar = useCallback(async () => {
    try { setEstado(await pedir("GET", "/api/equipo/estado")); setAviso(""); } catch (e) { if (!alSalir(e)) setAviso(e.message); }
  }, [alSalir]);
  useEffect(() => { if (!conectado) return undefined; cargar(); const i = setInterval(cargar, 60000); return () => clearInterval(i); }, [conectado, cargar]);

  // La ubicación se va leyendo de fondo para que checar sea inmediato.
  useEffect(() => {
    if (!conectado || !estado || estado.prueba || !navigator.geolocation) return undefined;
    const id = navigator.geolocation.watchPosition((p) => { pos.current = { lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy, t: Date.now() }; }, () => {}, { enableHighAccuracy: true, maximumAge: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [conectado, estado?.prueba, !!estado]); // eslint-disable-line react-hooks/exhaustive-deps

  const listo = useCallback(() => { setRes(null); setPin({ quien: "", pin: "" }); setRegistro(null); setCiclo((c) => c + 1); setVista("camara"); }, []);
  // Al prender la pantalla vuelve directo a la cámara. Una vez al día se recarga para tomar la versión más nueva.
  useEffect(() => {
    const alVer = () => {
      if (document.visibilityState !== "visible") { setVista((v) => (v === "camara" ? "reposo" : v)); return; }
      if (navigator.onLine && Date.now() - abiertaDesde.current > 20 * 3600 * 1000) { window.location.reload(); return; }
      if (leerLlave()) { cargar(); listo(); }
    };
    document.addEventListener("visibilitychange", alVer);
    return () => document.removeEventListener("visibilitychange", alVer);
  }, [cargar, listo]);
  // El resultado se quita solo para dar paso a la siguiente persona.
  useEffect(() => { if (vista !== "resultado") return undefined; const t = setTimeout(listo, res?.pase ? 7000 : 5000); return () => clearTimeout(t); }, [vista, res, listo]);
  useEffect(() => { if (vista !== "pin" && vista !== "registrar") return undefined; const t = setTimeout(listo, 60000); return () => clearTimeout(t); }, [vista, pin, listo]);

  const mostrar = (r) => { setRes(r); setVista("resultado"); };
  const lugarActual = () => (pos.current && Date.now() - pos.current.t < 5 * 60 * 1000 ? { lat: pos.current.lat, lng: pos.current.lng, precision: pos.current.precision } : {});
  const checar = async (datos) => {
    setOcupado(true);
    try {
      const r = await pedir("POST", "/api/equipo/checar", { ...datos, ...lugarActual() });
      const nombre = r.empleado.split(" ")[0], extra = r.parecido != null ? ` · diferencia ${r.parecido}` : "";
      if (r.tipo === "repetida") mostrar({ ok: true, titulo: `Hola, ${nombre}`, texto: `Ya habías registrado tu ${r.de} a las ${r.hora}${extra}` });
      else mostrar({ ok: true, titulo: r.tipo === "entrada" ? `Hola, ${nombre}` : `Hasta luego, ${nombre}`, texto: `${r.tipo === "entrada" ? "Entrada" : "Salida"} registrada a las ${r.hora}${extra}`, completo: r.empleado, pase: r.pase });
    } catch (e) { if (!alSalir(e)) mostrar({ ok: false, titulo: "No se registró", texto: `${e.message}${e.parecido != null ? ` (diferencia ${Math.round(e.parecido * 1000) / 1000})` : ""}` }); }
    setOcupado(false);
  };
  const conocido = async (descriptor) => {
    const r = await pedir("POST", "/api/equipo/conocido", { descriptor });
    return r.conocido ? null : `No te reconocemos. Acércate, busca buena luz e inténtalo de nuevo.${r.parecido != null ? ` (diferencia ${r.parecido})` : ""}`;
  };
  const anular = async () => {
    setOcupado(true);
    try { await pedir("POST", "/api/equipo/anular", { pase: res.pase }); mostrar({ ok: true, titulo: "Checada anulada", texto: "Inténtalo de nuevo o usa tu PIN." }); } catch (e) { if (!alSalir(e)) mostrar({ ok: false, titulo: "No se anuló", texto: e.message }); }
    setOcupado(false);
  };
  const registrar = async (descriptores) => {
    setOcupado(true);
    try { await pedir("POST", "/api/equipo/registrar", { ...registro, descriptores }); mostrar({ ok: true, titulo: "Rostro registrado", texto: `${registro.nombre} ya puede checar.` }); await cargar(); }
    catch (e) { if (!alSalir(e)) mostrar({ ok: false, titulo: "No se registró", texto: e.message }); }
    setOcupado(false);
  };
  const clavePersona = (p) => `${p.sucursal}|${p.nombre}`;

  return (
    <div style={{ minHeight: "100dvh", background: C.fondo, color: C.texto, fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif", display: "flex", justifyContent: "center", boxSizing: "border-box", padding: "24px 18px" }}>
      <main style={{ width: "100%", maxWidth: 460, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18, textAlign: "center" }}>
        {!conectado ? <Vincular aviso={aviso} onListo={() => { setAviso(""); setConectado(true); listo(); }} /> : (
          <>
            <header>
              <div style={{ fontSize: 15, color: C.suave, fontWeight: 600 }}>{estado ? estado.lugar : "Checador"}</div>
              <Reloj />
              {estado?.prueba && <div style={{ fontSize: 13, color: "#F2C879", marginTop: 6 }}>Modo de prueba: no afecta la asistencia real</div>}
            </header>

            {!estado && <div style={{ color: C.suave, fontSize: 16, padding: 24 }}>{aviso || "Cargando…"}{aviso && <div style={{ marginTop: 16 }}><button onClick={cargar} style={btn(true)}>Intentar de nuevo</button></div>}</div>}

            {estado && vista === "camara" && (ocupado ? <div style={{ fontSize: 24, fontWeight: 700, padding: "60px 0" }}>Reconociendo…</div>
              : estado.hayRostros ? <CamaraRostro key={ciclo} modo="identificar" continuo oscuro onListo={(descriptores) => checar({ descriptores })} onInactivo={() => setVista("reposo")} onPrimera={conocido} onRechazo={(t) => mostrar({ ok: false, titulo: "No se registró", texto: t })} />
              : <div style={{ background: C.panel, borderRadius: 16, padding: 24, fontSize: 16, lineHeight: 1.5 }}>Todavía no hay rostros registrados para este lugar. Se registran en Administración › Alta de personal.</div>)}

            {estado && vista === "reposo" && <button onClick={listo} style={{ ...btn(false), background: C.panel, padding: "70px 20px", fontSize: 24, fontWeight: 700 }}>Toca para checar</button>}

            {vista === "resultado" && res && (
              <div role="status" style={{ background: res.ok ? C.okFondo : C.malFondo, borderRadius: 20, padding: "38px 22px" }}>
                <div aria-hidden="true" style={{ fontSize: 60, lineHeight: 1, color: res.ok ? C.ok : C.mal }}>{res.ok ? "✓" : "✕"}</div>
                <div style={{ fontSize: 30, fontWeight: 700, margin: "14px 0 8px" }}>{res.titulo}</div>
                <div style={{ fontSize: 18, lineHeight: 1.45, color: res.ok ? C.ok : C.mal }}>{res.texto}</div>
                {res.completo && <div style={{ fontSize: 14, color: C.suave, marginTop: 8 }}>{res.completo}</div>}
                <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 22, flexWrap: "wrap" }}>
                  {res.pase && <button disabled={ocupado} onClick={anular} style={btn(false)}>No soy yo</button>}
                  <button onClick={listo} style={btn(!res.pase)}>{res.ok ? "Siguiente" : "Intentar de nuevo"}</button>
                </div>
              </div>
            )}

            {vista === "pin" && estado && (
              <form onSubmit={(e) => { e.preventDefault(); const p = estado.conPin.find((x) => clavePersona(x) === pin.quien); if (p) checar({ ...p, pin: pin.pin }); }} style={{ display: "grid", gap: 14, textAlign: "left" }}>
                <label style={{ fontSize: 14, color: C.suave }}>Tu nombre
                  <select required value={pin.quien} onChange={(e) => setPin({ ...pin, quien: e.target.value })} style={{ ...campo, marginTop: 6 }}><option value="">Elige tu nombre</option>{estado.conPin.map((p) => <option key={clavePersona(p)} value={clavePersona(p)}>{p.nombre}</option>)}</select>
                </label>
                <label style={{ fontSize: 14, color: C.suave }}>Tu PIN de 6 números
                  <input required type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin.pin} onChange={(e) => setPin({ ...pin, pin: e.target.value.replace(/\D/g, "") })} style={{ ...campo, marginTop: 6, fontSize: 26, letterSpacing: 10, textAlign: "center" }} />
                </label>
                <div style={{ display: "flex", gap: 10 }}><button type="submit" disabled={ocupado || pin.pin.length !== 6} style={{ ...btn(true), flex: 1, opacity: ocupado || pin.pin.length !== 6 ? 0.5 : 1 }}>Checar</button><button type="button" onClick={listo} style={btn(false)}>Cancelar</button></div>
              </form>
            )}

            {vista === "registrar" && estado && (
              <div style={{ display: "grid", gap: 10 }}>
                <div style={{ fontSize: 20, fontWeight: 700 }}>¿Quién va a registrar su rostro?</div>
                <div style={{ fontSize: 14, color: C.suave }}>Debe hacerlo la propia persona, con su encargado presente.</div>
                {estado.porRegistrar.map((p) => <button key={clavePersona(p)} onClick={() => { setRegistro(p); setVista("tomaRegistro"); }} style={{ ...btn(false), background: C.panel }}>{p.nombre}</button>)}
                <button onClick={listo} style={btn(false)}>Cancelar</button>
              </div>
            )}
            {vista === "tomaRegistro" && registro && (
              <>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{registro.nombre}</div>
                {ocupado ? <div style={{ fontSize: 22, padding: "60px 0" }}>Guardando…</div> : <CamaraRostro modo="registrar" oscuro onListo={registrar} onCancelar={listo} />}
              </>
            )}

            {estado && (vista === "camara" || vista === "reposo") && !ocupado && (
              <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                {estado.conPin.length > 0 && <button onClick={() => setVista("pin")} style={btn(false)}>Usar PIN</button>}
                {estado.porRegistrar.length > 0 && <button onClick={() => setVista("registrar")} style={btn(false)}>Registrar mi rostro</button>}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
