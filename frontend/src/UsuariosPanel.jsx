import { useState } from "react";
import { createPortal } from "react-dom";
import { X, Users, Wifi, History } from "lucide-react";
import UsuariosConectados from "./UsuariosConectados.jsx";
import CambiosUsuarios from "./CambiosUsuarios.jsx";

// Menú "Usuarios" (solo dueños): quién está conectado ahora y la bitácora de cambios.
export default function UsuariosPanel({ onCerrar }) {
  const [tab, setTab] = useState("conectados");
  const tabBtn = (id, Icon, txt) => (
    <button onClick={() => setTab(id)} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "none", background: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700, padding: "10px 14px", color: tab === id ? "#0F6E66" : "#8C8C97", borderBottom: tab === id ? "2px solid #0F6E66" : "2px solid transparent" }}>
      <Icon size={14} /> {txt}
    </button>
  );
  return createPortal(
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar(); }} style={{ position: "fixed", top: 0, left: 0, width: "100vw", height: "100vh", background: "rgba(0,0,0,.45)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
      <div style={{ background: "#fff", borderRadius: 14, width: 920, maxWidth: "94vw", height: "85vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,.3)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 20px 0" }}>
          <Users size={18} color="#0F6E66" />
          <div style={{ flex: 1, fontWeight: 700, fontSize: 15, color: "#16161B" }}>Usuarios</div>
          <button onClick={onCerrar} aria-label="Cerrar" style={{ border: "none", background: "transparent", cursor: "pointer", padding: 6, display: "flex" }}><X size={18} /></button>
        </div>
        <div style={{ display: "flex", gap: 4, padding: "0 12px", borderBottom: "1px solid #E6E3DB" }}>
          {tabBtn("conectados", Wifi, "Usuarios conectados")}
          {tabBtn("cambios", History, "Cambios")}
        </div>
        <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
          {tab === "conectados" ? <UsuariosConectados /> : <CambiosUsuarios />}
        </div>
      </div>
    </div>,
    document.body
  );
}
