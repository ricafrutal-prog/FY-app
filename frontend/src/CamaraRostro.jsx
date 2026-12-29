import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cargarRostro, leerCuadro, descriptorDe, seguir, giroCompleto } from "./rostro";

// Cámara del checador por rostro. No guarda ni envía fotos: entrega los números del rostro en `onListo`.
//   modo "registrar": tres tomas de frente.
//   modo "identificar": de frente → girar la cara al lado que se pida, sin brincos (para que no sirvan fotos) → de
//   frente. `onPrimera` recibe la primera toma y puede devolver un mensaje para detenerse ahí (rostro desconocido).
// `continuo` (equipo fijo): espera a la siguiente persona sin límite de tiempo; si en 3 minutos no hay nadie,
// apaga la cámara y avisa con `onInactivo`.
const DE_FRENTE = (g) => g > 0.39 && g < 0.61;
const LIMITE_MS = 40000, INACTIVO_MS = 3 * 60 * 1000, LIMITE_GIRO_MS = 12000;
const PASOS = 3;
const errorCamara = (e) => {
  if (e?.name === "NotAllowedError") return "No hay permiso para usar la cámara. Actívalo en el navegador (ícono junto a la dirección) e inténtalo de nuevo.";
  if (e?.name === "NotFoundError" || e?.name === "OverconstrainedError") return "Este equipo no tiene cámara.";
  if (e?.name === "NotReadableError") return "Otra aplicación está usando la cámara. Ciérrala e inténtalo de nuevo.";
  return e?.message || "No se pudo abrir la cámara.";
};

export default function CamaraRostro({ modo, onListo, onCancelar, onInactivo, onPrimera, onRechazo, continuo = false, oscuro = false }) {
  const videoRef = useRef(null);
  const [texto, setTexto] = useState("Preparando la cámara…");
  const [paso, setPaso] = useState(0);
  const [error, setError] = useState("");
  const [vuelta, setVuelta] = useState(0);
  const avisos = useRef({});
  avisos.current = { onListo, onInactivo, onPrimera, onRechazo };

  useEffect(() => {
    let vivo = true, flujo = null;
    const parar = () => { if (flujo) flujo.getTracks().forEach((t) => t.stop()); };
    const espera = (ms) => new Promise((r) => setTimeout(r, ms));
    setError(""); setPaso(0); setTexto("Preparando la cámara…");
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no permite usar la cámara. Usa Chrome o Safari actualizado.");
        const [f, s] = await Promise.all([
          cargarRostro(),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }).then((x) => { flujo = x; if (!vivo) parar(); return x; }),
        ]);
        if (!vivo) return;
        const video = videoRef.current;
        video.srcObject = s;
        await video.play();
        const lado = Math.random() < 0.5 ? "izquierda" : "derecha";
        const inicio = Date.now(), tomas = [];
        let etapa = 0, estables = 0, vista = Date.now(), desdeEtapa = Date.now();
        let previo = null, frente = 0.5, rechazo = null, intento = 0, avisoHasta = 0;
        const reiniciar = () => { etapa = 0; estables = 0; tomas.length = 0; previo = null; rechazo = null; intento += 1; setPaso(0); };
        while (vivo) {
          if (!continuo && Date.now() - inicio > LIMITE_MS) throw new Error("Se acabó el tiempo. Inténtalo de nuevo.");
          if (continuo && Date.now() - vista > INACTIVO_MS) { parar(); avisos.current.onInactivo?.(); return; }
          if (continuo && etapa > 0 && Date.now() - desdeEtapa > LIMITE_GIRO_MS) reiniciar();
          if (flujo.getVideoTracks()[0]?.readyState === "ended") throw new Error("Se apagó la cámara. Inténtalo de nuevo.");
          const c = await leerCuadro(f, video);
          if (!vivo) return;
          if (rechazo) { parar(); avisos.current.onRechazo?.(rechazo); return; }
          if (!c.sinCara) vista = Date.now();
          if (c.aviso) {
            setTexto(c.aviso); estables = 0;
            // Si la cara desaparece a media toma se empieza de nuevo: podría ser otra persona.
            if (c.sinCara && etapa > 0 && Date.now() - vista > 700) reiniciar();
            await espera(continuo && c.sinCara && etapa === 0 ? 200 : 80); continue;
          }
          const girando = modo === "identificar" && etapa === 1;
          if (modo === "identificar" && etapa > 0 && !seguir(previo, c)) { reiniciar(); avisoHasta = Date.now() + 1800; setTexto("Gira más despacio, sin salir del óvalo"); await espera(60); continue; }
          previo = c;
          const bien = girando ? giroCompleto(lado, c.giro, frente) : DE_FRENTE(c.giro);
          if (Date.now() > avisoHasta) setTexto(girando ? `Gira la cara a tu ${lado}` : etapa === 0 ? "Mira de frente a la cámara" : modo === "registrar" ? "Muy bien, sigue de frente" : "Vuelve a mirar de frente");
          estables = bien ? estables + 1 : 0;
          if (estables < 2) { await espera(60); continue; }
          estables = 0;
          if (!girando) {
            const d = await descriptorDe(f, video);
            if (!vivo) return;
            if (!d) continue;
            tomas.push(d);
            // Mientras gira la cara, el servidor ya revisa si la conoce: a un desconocido se le avisa de inmediato.
            if (modo === "identificar" && etapa === 0) {
              frente = c.giro; vista = Date.now();
              const n = intento;
              avisos.current.onPrimera?.(d).then((m) => { if (m && n === intento) rechazo = m; }).catch(() => {});
            }
          }
          etapa += 1; desdeEtapa = Date.now(); setPaso(etapa);
          if (etapa >= PASOS) { parar(); setTexto("Un momento…"); avisos.current.onListo(tomas); return; }
          await espera(modo === "registrar" ? 500 : 150);
        }
      } catch (e) { parar(); if (vivo) setError(errorCamara(e)); }
    })();
    return () => { vivo = false; parar(); };
  }, [modo, vuelta, continuo]);

  const boton = { border: `1px solid ${oscuro ? "#3A4442" : "#E6E3DB"}`, background: "transparent", color: "inherit", fontSize: 14, fontWeight: 600, padding: "10px 18px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit" };
  return (
    <div style={{ textAlign: "center" }}>
      {error ? (
        <div role="alert" style={{ background: "#FBE7E5", color: "#A32D27", borderRadius: 10, padding: "14px 16px", fontSize: 14, fontWeight: 600 }}>{error}</div>
      ) : (
        <>
          <div style={{ position: "relative", width: "100%", maxWidth: 420, margin: "0 auto", aspectRatio: oscuro ? "1 / 1" : "4 / 3", borderRadius: 20, overflow: "hidden", background: "#16161B" }}>
            <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }} />
            <div style={{ position: "absolute", left: "50%", top: "50%", height: "82%", aspectRatio: "3 / 4", transform: "translate(-50%, -50%)", border: `4px solid ${paso ? "#3FBF75" : "#fff"}`, borderRadius: "50%", boxShadow: "0 0 0 999px rgba(0,0,0,.4)" }} />
          </div>
          <div aria-live="polite" style={{ fontSize: oscuro ? 24 : 18, fontWeight: 700, margin: "16px 0 10px", minHeight: oscuro ? 32 : 24 }}>{texto}</div>
          <div style={{ display: "flex", gap: 6, justifyContent: "center" }}>
            {Array.from({ length: PASOS }, (_, i) => <span key={i} style={{ width: 36, height: 5, borderRadius: 9, background: i < paso ? "#3FBF75" : oscuro ? "#3A4442" : "#D9D6CE" }} />)}
          </div>
        </>
      )}
      <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 16 }}>
        {error && <button type="button" onClick={() => setVuelta((v) => v + 1)} style={{ ...boton, border: "none", background: "#0F6E66", color: "#fff" }}>Intentar de nuevo</button>}
        {onCancelar && <button type="button" onClick={onCancelar} style={boton}>Cancelar</button>}
      </div>
    </div>
  );
}

// Ventana sobre toda la pantalla. Se dibuja fuera de la app para que el modo oscuro no invierta los colores del video.
export function VentanaRostro({ titulo, onCerrar, children, ancho = 480 }) {
  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", zIndex: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-label={titulo} style={{ background: "#fff", color: "#16161B", borderRadius: 16, width: ancho, maxWidth: "100%", maxHeight: "94vh", overflowY: "auto", padding: 22, boxSizing: "border-box", fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{titulo}</div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" style={{ border: "none", background: "none", cursor: "pointer", color: "#6B6B76", fontSize: 24, lineHeight: 1 }}>×</button>
        </div>
        {children}
      </div>
    </div>, document.body);
}
