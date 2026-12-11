// Cuentas por cobrar — cálculos puros (misma lógica que el Excel "Cuentas por cobrar 2026").
//
// Colecciones:
//   "cxc_clientes":   { id, nombre, tipo, celular, correo, diasCredito }
//   "cxc_documentos": un documento por mes de emisión: { id: "AAAA-MM", mes, documentos: [doc] }
//   doc: { id, oc, fecha, clienteId, cliente, importe, tipo, formaPago, diasCredito, nota, abonos: [{ id, fecha, importe, glosa }] }
//
// Reglas (igual que el Excel):
//   vence = fecha + días de crédito · por cobrar = importe − abonado
//   días por vencer = vence − hoy (negativo = días vencido); si ya está pagado, 0
//   estado: Pagado (por cobrar = 0) · Vencido (vence antes de hoy) · No vencido
//   condición: Contado (0 días) · Crédito

import { normTxt } from "./ventasAlmacenUtil";
export const TIPOS_CXC = ["FRANQUICIA", "SUCURSAL PROPIA", "VENTA AL PUBLICO", "EMPLEADO"];
export const FORMAS_PAGO = ["EFECTIVO", "DEPOSITO", "TRANSFERENCIA", "DEPOSITO / TRANSFERENCIA", "EFECTIVO / TRANSFERENCIA"];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const utc = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const diasEntre = (desde, hasta) => Math.round((utc(hasta) - utc(desde)) / 86400000);
export const sumarDias = (iso, n) => { const f = new Date(utc(iso) + (Number(n) || 0) * 86400000); return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, "0")}-${String(f.getUTCDate()).padStart(2, "0")}`; };

// Un documento con todo lo calculado.
export function calcDoc(d, hoy) {
  const abonado = r2((d.abonos || []).reduce((s, a) => s + (Number(a.importe) || 0), 0));
  const porCobrar = r2((Number(d.importe) || 0) - abonado);
  const dias = Number(d.diasCredito) || 0;
  const vence = sumarDias(d.fecha, dias);
  const pagado = porCobrar <= 0.004;
  const diasPorVencer = pagado ? 0 : diasEntre(hoy, vence);
  const estado = pagado ? "Pagado" : diasPorVencer < 0 ? "Vencido" : "No vencido";
  const ultimo = (d.abonos || []).map((a) => a.fecha).filter(Boolean).sort().slice(-1)[0] || "";
  return { ...d, abonado, porCobrar: pagado ? 0 : porCobrar, vence, diasPorVencer, estado, condicion: dias === 0 ? "Contado" : "Crédito", ultimoAbono: ultimo };
}

// Resumen por cliente (solo lo que todavía se debe): vencido, no vencido, total y el documento más vencido.
export function resumenPorCliente(docs) {
  const mapa = new Map();
  for (const d of docs) {
    if (d.estado === "Pagado") continue;
    const k = d.clienteId || d.cliente || "—";
    const c = mapa.get(k) || { clave: k, cliente: d.cliente || "—", tipo: d.tipo || "", docs: 0, vencido: 0, noVencido: 0, total: 0, masVencido: 0 };
    c.docs++;
    if (d.estado === "Vencido") { c.vencido = r2(c.vencido + d.porCobrar); c.masVencido = Math.max(c.masVencido, -d.diasPorVencer); }
    else c.noVencido = r2(c.noVencido + d.porCobrar);
    c.total = r2(c.total + d.porCobrar);
    mapa.set(k, c);
  }
  return [...mapa.values()].sort((a, b) => b.total - a.total);
}

// Antigüedad de lo vencido.
export const TRAMOS = [["No vencido", null, null], ["1 a 30 días", 1, 30], ["31 a 60 días", 31, 60], ["61 a 90 días", 61, 90], ["Más de 90 días", 91, Infinity]];
export function antiguedadCxc(docs) {
  return TRAMOS.map(([nombre, min, max]) => {
    const lista = docs.filter((d) => d.estado !== "Pagado" && (min == null ? d.estado === "No vencido" : d.estado === "Vencido" && -d.diasPorVencer >= min && -d.diasPorVencer <= max));
    return { nombre, docs: lista.length, importe: r2(lista.reduce((s, d) => s + d.porCobrar, 0)) };
  });
}

export const totalesCxc = (docs) => {
  const abiertos = docs.filter((d) => d.estado !== "Pagado");
  const vencido = r2(abiertos.filter((d) => d.estado === "Vencido").reduce((s, d) => s + d.porCobrar, 0));
  const noVencido = r2(abiertos.filter((d) => d.estado === "No vencido").reduce((s, d) => s + d.porCobrar, 0));
  return { abiertos: abiertos.length, vencido, noVencido, total: r2(vencido + noVencido) };
};

export const siguienteOC = (docs) => docs.reduce((m, d) => Math.max(m, Number(d.oc) || 0), 0) + 1;

// ---- Rentas y regalías: cobros mensuales por cliente que se vuelven documentos por cobrar ----
// Cada cobro generado queda como documento con concepto ("RENTA" | "REGALIAS") y periodo ("AAAA-MM") para no duplicarse.
export const primerDiaMes = (mes) => `${mes}-01`;
export const ultimoDiaMes = (mes) => { const [y, m] = mes.split("-").map(Number); return sumarDias(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1); };
export const mesAnteriorDe = (iso) => { const [y, m] = iso.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
export const regaliaDe = (venta, pct) => r2((Number(venta) || 0) * (Number(pct) || 0) / 100);
// Venta total del mes de una sucursal (nombre tal como sale en Ventas de sucursales), sumando todos sus días.
export const ventaDelMes = (filas, sucursal) => r2((filas || []).filter((f) => f.sucursal === sucursal).reduce((s, f) => s + (Number(f.total) || 0), 0));
export const cobroGenerado = (docs, clienteId, concepto, periodo) => docs.find((d) => d.clienteId === clienteId && d.concepto === concepto && d.periodo === periodo) || null;


// Ventas de almacén -> documentos por cobrar. Toda venta de la pestaña "Ventas" (empleado, franquicia, venta al público;
// no sucursales propias), no cancelada y de un cliente registrado, es un documento por cobrar (id "cxv-<id de la venta>").
// Es repetible: no duplica las que ya pasaron, y quita las que dejaron de aplicar (venta eliminada) si no tienen abonos.
export function sincronizarVentasAlmacen(meses, ventasDocs, clientes, quien) {
  const porNombre = new Map(clientes.map((c) => [normTxt(c.nombre), c]));
  const elegibles = [];
  const sinCliente = new Map();
  for (const d of ventasDocs) for (const v of d.ventas || []) {
    if (v.cancelada || (v.tipo || "") === "SUCURSAL PROPIA") continue;
    const c = porNombre.get(normTxt(v.cliente));
    if (c) elegibles.push({ v, c });
    else { const k = v.cliente || "(sin nombre)"; const x = sinCliente.get(k) || { nombre: k, n: 0, total: 0 }; x.n++; x.total += Number(v.total) || 0; sinCliente.set(k, x); }
  }
  const vivos = new Set(elegibles.map((e) => e.v.id));
  const yaEstan = new Set();
  for (const m of meses) for (const d of m.documentos || []) if (d.ventaId) yaEstan.add(d.ventaId);
  const ahora = new Date().toISOString();
  const nuevos = elegibles.filter((e) => !yaEstan.has(e.v.id)).map(({ v, c }) => ({
    id: `cxv-${v.id}`, ventaId: v.id, origen: "ventas_almacen", oc: Number(v.folio) || 0, fecha: v.fecha, clienteId: c.id, cliente: c.nombre,
    importe: Number(v.total) || 0, tipo: v.tipo || c.tipo || "", formaPago: "", diasCredito: Number(c.diasCredito) || 0,
    nota: `Venta de almacén folio ${v.folio || "s/f"}`, abonos: [], creadoEn: ahora, creadoPor: quien || "sistema",
  }));
  let quitadas = 0;
  let sig = meses.map((m) => {
    const docs = m.documentos || [];
    const quedan = docs.filter((d) => !(d.ventaId && !vivos.has(d.ventaId) && !(d.abonos || []).length));
    if (quedan.length === docs.length) return m;
    quitadas += docs.length - quedan.length;
    return { ...m, documentos: quedan };
  });
  for (const mes of [...new Set(nuevos.map((d) => d.fecha.slice(0, 7)))]) {
    const lista = nuevos.filter((d) => d.fecha.slice(0, 7) === mes);
    sig = sig.some((m) => m.id === mes) ? sig.map((m) => (m.id === mes ? { ...m, documentos: [...(m.documentos || []), ...lista] } : m)) : [...sig, { id: mes, mes, documentos: lista }];
  }
  return { meses: nuevos.length || quitadas ? sig : meses, agregadas: nuevos.length, quitadas, sinCliente: [...sinCliente.values()].sort((a, b) => b.total - a.total) };
}


// ---- Aplicar un depósito del banco a documentos por cobrar ----
// Reparte "monto" entre los documentos (ya ordenados del más antiguo al más nuevo), liquidando uno por uno.
export function asignarAntiguosPrimero(docs, monto) {
  let resto = r2(monto);
  const out = [];
  for (const d of docs) {
    if (resto <= 0.004) break;
    const imp = Math.min(d.porCobrar, resto);
    if (imp > 0.004) { out.push({ docId: d.id, importe: r2(imp) }); resto = r2(resto - imp); }
  }
  return out;
}
// Busca un grupo de documentos (completos) cuya suma sea exactamente el monto. Mira hasta 26 documentos, de los más antiguos. null si no hay.
export function subconjuntoExacto(docs, monto) {
  const objetivo = Math.round(monto * 100);
  const items = docs.map((d) => ({ id: d.id, c: Math.round(d.porCobrar * 100) })).filter((x) => x.c > 0 && x.c <= objetivo).slice(0, 26);
  const alcance = new Map([[0, null]]);
  for (let i = 0; i < items.length; i++) {
    for (const s of [...alcance.keys()]) {
      const t = s + items[i].c;
      if (t > objetivo || alcance.has(t)) continue;
      alcance.set(t, { prev: s, i });
      if (t === objetivo) {
        const out = [];
        for (let k = t; k !== 0;) { const p = alcance.get(k); out.push({ docId: items[p.i].id, importe: r2(items[p.i].c / 100) }); k = p.prev; }
        return out.reverse();
      }
    }
    if (alcance.size > 600000) return null;
  }
  return null;
}
