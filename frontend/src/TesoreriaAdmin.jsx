import { useEffect, useMemo, useState } from "react";
import { apiFetch, getUsername } from "./auth";
import { getArqueo } from "./arqueoCompartido";
import { SALDO_ID, movimientoVacio, tesNum, limpiarMonto, soloDigitos, movimientoValido, totalesDe, camposLigados, esLigado } from "./tesoreriaUtil";

// Configuración de cuenta › Tesorería: editar o eliminar lo que se capturó en Tesorería
// (y corregir el saldo inicial). Solo el nivel alto (administradores).
const C = { ink: "#16161B", muted: "#8C8C97", line: "#E6E3DB", paper: "#F1F3F2", brand: "#0F6E66", bad: "#D6453F", ok: "#2E9E5B" };
const campo = { padding: "7px 8px", borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 12.5, fontFamily: "inherit", background: "#fff", boxSizing: "border-box", width: "100%", minWidth: 0 };
const dinero = (n) => `${n < 0 ? "-" : ""}$${Math.abs(Number(n) || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const COLS = "70px repeat(3, minmax(0, 1fr)) minmax(0, 1.2fr) minmax(0, 2.2fr) 110px 110px 26px";
const ORDEN = ["folio", "categoria", "subcategoria", "detalle", "nombre", "concepto", "ingreso", "egreso"];
const ROTULOS = { folio: "Folio", categoria: "Área general", subcategoria: "Centro de costo", detalle: "Categoría", nombre: "Responsable", concepto: "Concepto", ingreso: "Ingreso", egreso: "Egreso" };
const dosPalabras = (t) => { const p = t.split(/\s+/); return p.length > 2 ? p.slice(0, 2).join(" ") : t; };
const btn = (peligro, lleno) => ({ border: lleno ? "none" : `1px solid ${peligro ? C.bad : C.line}`, background: lleno ? C.brand : "#fff", color: lleno ? "#fff" : peligro ? C.bad : C.ink, fontSize: 12, fontWeight: 600, padding: "6px 14px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit" });

async function llamar(metodo, url, cuerpo) {
  const r = await apiFetch(url, { method: metodo, headers: { "Content-Type": "application/json" }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error || "No se pudo completar la acción");
  return d;
}

export default function TesoreriaAdmin() {
  const [capturas, setCapturas] = useState(null);
  const [saldo, setSaldo] = useState(undefined); // undefined = cargando, null = sin saldo inicial
  const [error, setError] = useState("");
  const [mes, setMes] = useState("");
  const [editando, setEditando] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [seccion, setSeccion] = useState("capturas"); // capturas | arqueos
  const [arqueos, setArqueos] = useState(null);
  const [editArq, setEditArq] = useState(null);
  const [saldoTxt, setSaldoTxt] = useState("");
  const [fechaSaldoTxt, setFechaSaldoTxt] = useState(""); // fecha a la que corresponde el saldo inicial
  const [folioITxt, setFolioITxt] = useState(""); // primer folio de ingresos
  const [folioETxt, setFolioETxt] = useState(""); // primer folio de egresos
  const [reinFecha, setReinFecha] = useState(""); // reinicio de folios: a partir de qué fecha
  const [reinI, setReinI] = useState("1");
  const [reinE, setReinE] = useState("1");
  const [resp, setResp] = useState(null); // responsables de la captura (lista "encargados_tesoreria")
  const [nuevoResp, setNuevoResp] = useState("");

  const guardarResp = async (lista) => {
    try { await llamar("PUT", "/api/lists/encargados_tesoreria", lista); setResp(lista); }
    catch (e) { window.alert(e.message); }
  };
  const agregarResp = async () => {
    const n = nuevoResp.trim().replace(/\s+/g, " ");
    if (!n) return;
    if ((resp || []).some((x) => x.toLowerCase() === n.toLowerCase())) { window.alert("Ese responsable ya está en la lista."); return; }
    await guardarResp([...(resp || []), n]);
    setNuevoResp("");
  };
  const quitarResp = async (n) => {
    if (!window.confirm(`¿Quitar a ${n} de los responsables de captura? Lo ya capturado con su nombre se conserva.`)) return;
    await guardarResp((resp || []).filter((x) => x !== n));
  };

  useEffect(() => {
    apiFetch("/api/lists/encargados_tesoreria").then((r) => r.json()).then((d) => setResp(Array.isArray(d) ? d : [])).catch(() => setResp([]));
    apiFetch("/api/collections/tesoreria_capturas").then((r) => r.json()).then((d) => { if (Array.isArray(d)) setCapturas(d.filter((c) => c.estado !== "proceso")); else setError("No se pudo cargar Tesorería"); }).catch(() => setError("No se pudo cargar Tesorería"));
    apiFetch("/api/collections/tesoreria_arqueos").then((r) => r.json()).then((d) => setArqueos(Array.isArray(d) ? d : [])).catch(() => setArqueos([]));
    apiFetch("/api/collections/tesoreria_saldo").then((r) => r.json()).then((d) => {
      const doc = Array.isArray(d) ? d.find((x) => x.id === SALDO_ID) : null;
      setSaldo(doc || null);
      setSaldoTxt(doc ? String(doc.monto) : "");
      setFechaSaldoTxt(doc && doc.fechaSaldo ? doc.fechaSaldo : "");
      setFolioITxt(doc && doc.folioIngreso != null ? String(doc.folioIngreso) : "");
      setFolioETxt(doc && doc.folioEgreso != null ? String(doc.folioEgreso) : "");
    }).catch(() => setSaldo(null));
  }, []);

  const filtradas = useMemo(() => (capturas || []).filter((c) => !mes || c.fecha.startsWith(mes)).sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.id).localeCompare(String(a.id))), [capturas, mes]);

  const escribirSaldo = async (cambios, aviso) => {
    try {
      const doc = { ...(saldo || { id: SALDO_ID, monto: tesNum(saldoTxt), creadoEn: new Date().toISOString(), creadoPor: getUsername() }), ...cambios, editadoPor: getUsername() };
      await llamar(saldo ? "PUT" : "POST", saldo ? `/api/collections/tesoreria_saldo/${SALDO_ID}` : "/api/collections/tesoreria_saldo", doc);
      setSaldo(doc);
      window.alert(aviso);
      return true;
    } catch (e) { window.alert(e.message); return false; }
  };
  // Saldo inicial y primer folio de ingresos / egresos.
  const guardarSaldo = async () => {
    if (!String(saldoTxt).trim()) { window.alert("Escribe el saldo inicial."); return; }
    const fi = Number(folioITxt), fe = Number(folioETxt);
    if ((folioITxt && !(fi > 0)) || (folioETxt && !(fe > 0))) { window.alert("Los folios deben ser números mayores a 0."); return; }
    if (!!folioITxt !== !!folioETxt) { window.alert("Escribe el primer folio de ingresos y el de egresos."); return; }
    await escribirSaldo({ monto: tesNum(saldoTxt), fechaSaldo: fechaSaldoTxt || null, ...(folioITxt ? { folioIngreso: fi, folioEgreso: fe } : {}) }, "Saldo inicial y folios guardados.");
  };
  // Reiniciar la numeración (por ejemplo al cambiar de año): los folios vuelven a empezar desde la fecha elegida.
  const reiniciarFolios = async () => {
    const fi = Number(reinI), fe = Number(reinE);
    if (!reinFecha) { window.alert("Elige la fecha desde la que empiezan los folios nuevos."); return; }
    if (!(fi > 0) || !(fe > 0)) { window.alert("Los folios deben ser números mayores a 0."); return; }
    if (!saldo) { window.alert("Primero captura el saldo inicial."); return; }
    if (!window.confirm(`¿Reiniciar los folios? Las capturas desde el ${reinFecha} empezarán en ingresos ${fi} y egresos ${fe}. Los folios ya guardados no cambian.`)) return;
    if (await escribirSaldo({ foliosDesde: reinFecha, folioIngreso: fi, folioEgreso: fe }, "Folios reiniciados.")) { setFolioITxt(String(fi)); setFolioETxt(String(fe)); }
  };
  const eliminarCaptura = async (c) => {
    if (!window.confirm(`¿Eliminar la captura del ${c.fecha} completa (${(c.movimientos || []).length} movimiento${(c.movimientos || []).length === 1 ? "" : "s"})?\n\nEl saldo se recalcula sin ella. No se puede deshacer.`)) return;
    try { await llamar("DELETE", `/api/collections/tesoreria_capturas/${c.id}`); setCapturas((p) => p.filter((x) => x.id !== c.id)); if (editando?.id === c.id) setEditando(null); }
    catch (e) { window.alert(e.message); }
  };
  const eliminarArqueo = async (a) => {
    if (!window.confirm(`¿Eliminar el arqueo del ${a.fecha}? No se puede deshacer.`)) return;
    try { await llamar("DELETE", `/api/collections/tesoreria_arqueos/${a.id}`); setArqueos((p) => p.filter((x) => x.id !== a.id)); if (editArq?.id === a.id) setEditArq(null); }
    catch (e) { window.alert(e.message); }
  };
  const guardarArqueo = async () => {
    const ar = getArqueo();
    if (!editArq.fecha || !String(editArq.encargado || "").trim()) { window.alert("Pon la fecha y quién contó."); return; }
    if (ar.aiTablaVacia(editArq.cantidades)) { window.alert("Captura el efectivo contado. Si ya no quieres el arqueo, usa Eliminar."); return; }
    setGuardando(true);
    try {
      const contado = ar.aiTotalConteo(editArq.cantidades);
      const doc = { ...editArq, encargado: editArq.encargado.trim(), contado, diferencia: (ar.aiCent(contado) - ar.aiCent(editArq.saldoSistema)) / 100, observaciones: String(editArq.observaciones || "").trim(), editadoPor: getUsername(), editadoEn: new Date().toISOString() };
      await llamar("PUT", `/api/collections/tesoreria_arqueos/${doc.id}`, doc);
      setArqueos((p) => p.map((x) => (x.id === doc.id ? doc : x)));
      setEditArq(null);
    } catch (e) { window.alert(e.message); }
    setGuardando(false);
  };
  const abrir = (c) => setEditando({
    ...c,
    movimientos: (c.movimientos || []).map((m) => ({ ...movimientoVacio(), ...m, ingreso: m.ingreso ? String(m.ingreso) : "", egreso: m.egreso ? String(m.egreso) : "" })),
  });
  const poner = (i, k, valor) => setEditando((p) => ({
    ...p,
    movimientos: p.movimientos.map((m, idx) => {
      if (idx !== i) return m;
      if (k === "folio") return { ...m, folio: /^[sn]{1,2}$/i.test(valor) ? valor.toUpperCase() : soloDigitos(valor) }; // número o SN (sin folio)
      if (k === "categoria" || k === "subcategoria" || k === "detalle") return { ...m, [k]: dosPalabras(valor).slice(0, 40) };
      if (k === "ingreso") { const v = limpiarMonto(valor); return { ...m, ingreso: v, egreso: v ? "" : m.egreso }; }
      if (k === "egreso") { const v = limpiarMonto(valor); return { ...m, egreso: v, ingreso: v ? "" : m.ingreso }; }
      return { ...m, [k]: valor };
    }),
  }));
  const quitarFila = (i) => setEditando((p) => ({ ...p, movimientos: p.movimientos.filter((_, idx) => idx !== i) }));
  const agregarFila = () => setEditando((p) => ({ ...p, movimientos: [...p.movimientos, movimientoVacio()] }));

  const guardar = async () => {
    if (!editando.fecha || !String(editando.encargado || "").trim()) { window.alert("Pon la fecha y el encargado."); return; }
    if (!editando.movimientos.length) { window.alert("La captura no tiene movimientos. Si ya no la quieres, usa Eliminar captura."); return; }
    if (!editando.movimientos.every(movimientoValido)) { window.alert("Cada movimiento necesita folio, concepto y un monto (ingreso o egreso, no los dos)."); return; }
    setGuardando(true);
    try {
      const doc = {
        ...editando,
        encargado: editando.encargado.trim(),
        movimientos: editando.movimientos.map((m) => ({ folio: String(m.folio).trim(), categoria: m.categoria.trim(), subcategoria: m.subcategoria.trim(), detalle: m.detalle.trim(), nombre: m.nombre.trim(), concepto: m.concepto.trim(), ingreso: tesNum(m.ingreso), egreso: tesNum(m.egreso), ...camposLigados(m) })),
        editadoPor: getUsername(), editadoEn: new Date().toISOString(),
      };
      await llamar("PUT", `/api/collections/tesoreria_capturas/${doc.id}`, doc);
      setCapturas((p) => p.map((x) => (x.id === doc.id ? doc : x)));
      setEditando(null);
    } catch (e) { window.alert(e.message); }
    setGuardando(false);
  };

  if (editArq) {
    const ar = getArqueo();
    const contado = ar.aiTotalConteo(editArq.cantidades);
    return (
      <div>
        <button onClick={() => setEditArq(null)} style={{ background: "none", border: "none", color: C.brand, fontSize: 12.5, fontWeight: 600, cursor: "pointer", padding: 0, marginBottom: 12 }}>‹ Tesorería</button>
        <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: "0 0 14px", color: C.ink }}>Editar arqueo de caja</h1>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Fecha</div><input type="date" value={editArq.fecha} onChange={(e) => setEditArq((p) => ({ ...p, fecha: e.target.value }))} style={{ ...campo, width: 170 }} /></div>
          <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Quién contó</div><input value={editArq.encargado || ""} onChange={(e) => setEditArq((p) => ({ ...p, encargado: e.target.value }))} style={{ ...campo, width: 240 }} /></div>
        </div>
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, display: "grid", gap: 12 }}>
          <ar.ArqueoTabla cantidades={editArq.cantidades || {}} onChange={(d, v) => setEditArq((p) => ({ ...p, cantidades: { ...(p.cantidades || {}), [d]: v } }))} />
          <ar.ArqueoResumen saldoSistema={editArq.saldoSistema} contado={contado} />
          <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Observaciones</div><input value={editArq.observaciones || ""} onChange={(e) => setEditArq((p) => ({ ...p, observaciones: e.target.value.slice(0, 240) }))} style={campo} /></div>
        </div>
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          <button onClick={() => setEditArq(null)} style={btn(false)}>Cancelar</button>
          <button onClick={guardarArqueo} disabled={guardando} style={{ ...btn(false, true), opacity: guardando ? 0.6 : 1 }}>{guardando ? "Guardando…" : "Guardar cambios"}</button>
        </div>
      </div>
    );
  }

  if (editando) {
    const tot = totalesDe(editando.movimientos);
    return (
      <div>
        <button onClick={() => setEditando(null)} style={{ background: "none", border: "none", color: C.brand, fontSize: 12.5, fontWeight: 600, cursor: "pointer", padding: 0, marginBottom: 12 }}>‹ Tesorería</button>
        <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: "0 0 14px", color: C.ink }}>Editar captura</h1>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Fecha</div><input type="date" value={editando.fecha} onChange={(e) => setEditando((p) => ({ ...p, fecha: e.target.value }))} style={{ ...campo, width: 170 }} /></div>
          <div><div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Encargado</div><input value={editando.encargado || ""} onChange={(e) => setEditando((p) => ({ ...p, encargado: e.target.value }))} style={{ ...campo, width: 240 }} /></div>
        </div>
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, overflowX: "auto" }}>
          <div style={{ minWidth: 1040, display: "grid", gap: 6 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 6, fontSize: 11, fontWeight: 700, color: C.muted }}>
              {ORDEN.map((k) => <div key={k}>{ROTULOS[k]}</div>)}<div />
            </div>
            {editando.movimientos.map((m, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: COLS, gap: 6, alignItems: "center" }}>
                {ORDEN.map((k) => (
                  <input key={k} readOnly={k === "folio" && m.entregaId != null} value={m[k]} onChange={(e) => poner(i, k, e.target.value)} inputMode={k === "folio" ? "numeric" : k === "ingreso" || k === "egreso" ? "decimal" : "text"} placeholder={k === "ingreso" || k === "egreso" ? "0.00" : ""} spellCheck={k === "concepto"} lang="es" style={{ ...campo, textAlign: k === "ingreso" || k === "egreso" ? "right" : "left" }} />
                ))}
                <button onClick={() => quitarFila(i)} title="Eliminar este movimiento" style={{ background: "none", border: "none", color: C.bad, fontSize: 18, lineHeight: 1, cursor: "pointer", padding: 0 }}>×</button>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, flexWrap: "wrap", gap: 10 }}>
            <button onClick={agregarFila} style={{ ...btn(false), color: C.brand, borderColor: C.brand }}>+ Agregar movimiento</button>
            <div style={{ fontSize: 12.5, color: C.ink, display: "flex", gap: 16 }}>
              <span>Ingresos <strong style={{ color: C.ok }}>{dinero(tot.ingresos)}</strong></span>
              <span>Egresos <strong style={{ color: C.bad }}>{dinero(tot.egresos)}</strong></span>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          <button onClick={() => setEditando(null)} style={btn(false)}>Cancelar</button>
          <button onClick={guardar} disabled={guardando} style={{ ...btn(false, true), opacity: guardando ? 0.6 : 1 }}>{guardando ? "Guardando…" : "Guardar cambios"}</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontSize: 24, fontWeight: 600, margin: "0 0 4px", color: C.ink }}>Tesorería</h1>
      <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 16 }}>Edita o elimina lo que se capturó en Tesorería. El saldo se recalcula solo.</div>

      <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 8 }}>Responsables de la captura</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input value={nuevoResp} onChange={(e) => setNuevoResp(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") agregarResp(); }} placeholder="Nombre del responsable" maxLength={80} style={{ ...campo, width: 260 }} />
          <button onClick={agregarResp} disabled={!nuevoResp.trim() || resp === null} style={{ ...btn(false, true), opacity: nuevoResp.trim() ? 1 : 0.5 }}>Agregar</button>
        </div>
        {resp === null ? <div style={{ fontSize: 12, color: C.muted }}>Cargando…</div> : resp.length === 0 ? <div style={{ fontSize: 12, color: C.muted }}>Todavía no hay responsables. Los que agregues aparecen al elegir "Encargado de la captura".</div> : (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {resp.map((n) => (
              <span key={n} style={{ display: "inline-flex", alignItems: "center", gap: 6, background: C.paper, border: `1px solid ${C.line}`, borderRadius: 99, padding: "4px 6px 4px 12px", fontSize: 12.5, color: C.ink }}>
                {n}
                <button onClick={() => quitarResp(n)} title={`Quitar a ${n}`} aria-label={`Quitar a ${n}`} style={{ background: "none", border: "none", color: C.bad, fontSize: 16, lineHeight: 1, cursor: "pointer", padding: "0 4px" }}>×</button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 2 }}>Saldo inicial y primeros folios</div>
        <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 8 }}>Con qué dinero arranca Tesorería y en qué número empiezan los folios de ingresos y de egresos (llevan numeración separada).{saldo && saldo.foliosDesde ? ` Los folios se cuentan desde el ${saldo.foliosDesde}.` : ""}</div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Saldo inicial</div>
            <input value={saldoTxt} onChange={(e) => setSaldoTxt(limpiarMonto(e.target.value))} inputMode="decimal" placeholder={saldo === undefined ? "Cargando…" : "$0.00"} style={{ ...campo, width: 160 }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Saldo al día</div>
            <input type="date" value={fechaSaldoTxt} onChange={(e) => setFechaSaldoTxt(e.target.value)} style={{ ...campo, width: 160 }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Primer folio de ingresos</div>
            <input value={folioITxt} onChange={(e) => setFolioITxt(soloDigitos(e.target.value))} inputMode="numeric" placeholder="1" style={{ ...campo, width: 150 }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Primer folio de egresos</div>
            <input value={folioETxt} onChange={(e) => setFolioETxt(soloDigitos(e.target.value))} inputMode="numeric" placeholder="1" style={{ ...campo, width: 150 }} />
          </div>
          <button onClick={guardarSaldo} disabled={saldo === undefined} style={btn(false, true)}>Guardar</button>
        </div>
        {saldo === null && <div style={{ fontSize: 11.5, color: C.muted, marginTop: 8 }}>Aún no se captura; Tesorería lo pedirá en la primera captura.</div>}
        <div style={{ fontSize: 11.5, color: C.muted, marginTop: 8 }}>Con "Saldo al día" solo cuentan para el saldo las capturas de esa fecha en adelante (vacío = todas). Ojo: los folios ya guardados no se renumeran. Si ya hay capturas con folios mayores, la numeración sigue después del último; para volver a empezar usa "Reiniciar folios".</div>
      </div>

      <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", marginBottom: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 2 }}>Reiniciar folios</div>
        <div style={{ fontSize: 11.5, color: C.muted, marginBottom: 8 }}>Por ejemplo al cambiar de año: a partir de la fecha elegida, los folios nuevos empiezan en los números que pongas. No cambia los folios ya capturados ni el saldo.</div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Empezar desde</div>
            <input type="date" value={reinFecha} onChange={(e) => setReinFecha(e.target.value)} style={{ ...campo, width: 160 }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Folio de ingresos</div>
            <input value={reinI} onChange={(e) => setReinI(soloDigitos(e.target.value))} inputMode="numeric" style={{ ...campo, width: 120 }} />
          </div>
          <div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Folio de egresos</div>
            <input value={reinE} onChange={(e) => setReinE(soloDigitos(e.target.value))} inputMode="numeric" style={{ ...campo, width: 120 }} />
          </div>
          <button onClick={reiniciarFolios} disabled={saldo === undefined} style={btn(true)}>Reiniciar folios</button>
        </div>
      </div>

      <div style={{ display: "inline-flex", background: "#fff", border: `1px solid ${C.line}`, borderRadius: 9, padding: 3, gap: 2, marginBottom: 14 }}>
        {[["capturas", "Capturas"], ["arqueos", "Arqueos de caja"]].map(([k, l]) => (
          <button key={k} onClick={() => setSeccion(k)} style={{ padding: "6px 13px", borderRadius: 6, border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 12, fontWeight: 600, background: seccion === k ? C.ink : "transparent", color: seccion === k ? "#fff" : C.muted }}>{l}</button>
        ))}
      </div>
      {seccion === "arqueos" && (
        <div style={{ display: "grid", gap: 8 }}>
          {arqueos === null && <div style={{ fontSize: 13, color: C.muted }}>Cargando…</div>}
          {arqueos && arqueos.length === 0 && <div style={{ background: "#fff", border: `1px dashed ${C.line}`, borderRadius: 12, padding: 18, fontSize: 13, color: C.muted, textAlign: "center" }}>No hay arqueos de caja.</div>}
          {(arqueos || []).slice().sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)) || String(y.id).localeCompare(String(x.id))).map((a) => (
            <div key={a.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>{a.fecha} · {a.encargado}</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>contado {dinero(a.contado)} · sistema {dinero(a.saldoSistema)} · {Number(a.diferencia) === 0 ? "cuadra" : `${a.diferencia > 0 ? "sobran" : "faltan"} ${dinero(Math.abs(a.diferencia))}`}{a.editadoPor ? ` · editado por ${a.editadoPor}` : ""}</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setEditArq({ ...a, cantidades: { ...(a.cantidades || {}) } })} style={btn(false)}>Editar</button>
                <button onClick={() => eliminarArqueo(a)} style={btn(true)}>Eliminar arqueo</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {seccion === "capturas" && (
        <>
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 11, color: C.muted, marginBottom: 3 }}>Mes</div>
        <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} style={{ ...campo, width: 170 }} />
      </div>
      {error && <div style={{ color: C.bad, fontSize: 13 }}>{error}</div>}
      {!capturas && !error && <div style={{ fontSize: 13, color: C.muted }}>Cargando…</div>}
      {capturas && filtradas.length === 0 && <div style={{ background: "#fff", border: `1px dashed ${C.line}`, borderRadius: 12, padding: 18, fontSize: 13, color: C.muted, textAlign: "center" }}>No hay capturas de tesorería con este filtro.</div>}
      <div style={{ display: "grid", gap: 8 }}>
        {filtradas.map((c) => {
          const t = totalesDe(c.movimientos || []);
          const n = (c.movimientos || []).length;
          return (
            <div key={c.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>{c.fecha} · {c.encargado}{c.cierreDirecto ? ` · Comprobación del gasto folio ${(c.movimientos || [])[0]?.gcFolio ?? ""}` : ""}</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{n} movimiento{n === 1 ? "" : "s"} · ingresos {dinero(t.ingresos)} · egresos {dinero(t.egresos)}{c.editadoPor ? ` · editado por ${c.editadoPor}` : ""}</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => abrir(c)} style={btn(false)}>Editar</button>
                <button onClick={() => eliminarCaptura(c)} style={btn(true)}>Eliminar captura</button>
              </div>
            </div>
          );
        })}
      </div>
        </>
      )}
    </div>
  );
}
