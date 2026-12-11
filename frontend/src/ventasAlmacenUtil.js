// Ventas de almacén: lectura del reporte del sistema actual (Excel/CSV) y utilidades.
// Colección "ventas_almacen": un documento por mes { id: "va_AAAA-MM", mes, ventas: [venta] }.
// venta = { id, fecha, folio, cliente, subtotal, iva, total, estado, cancelada, tipo, ord, importadoEn, importadoPor }
// Cuentas por cobrar se alimentará de aquí (las ventas con cliente registrado y no canceladas).
import { parseFechaBanco, parseMonto } from "./bancosUtil";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const normTxt = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const idDocVentas = (mes) => `va_${mes}`;
export const mesDeFecha = (f) => String(f).slice(0, 7);

// Adivina el renglón de encabezados y qué columna es cada dato.
export function adivinarMapeoVentas(filas) {
  let hdr = -1;
  for (let i = 0; i < Math.min(filas.length, 30); i++) {
    const celdas = (filas[i] || []).map(normTxt);
    const claves = celdas.filter((c) => /fecha|folio|factura|nota|documento|cliente|agente|razon|subtotal|iva|total|importe|estado|estatus|cancelad/.test(c)).length;
    if (claves >= 3) { hdr = i; break; }
  }
  const enc = hdr >= 0 ? (filas[hdr] || []).map(normTxt) : [];
  const col = (re) => enc.findIndex((c) => re.test(c));
  const m = {
    hdr,
    fila0: hdr >= 0 ? hdr + 1 : 0,
    fecha: col(/^fecha/),
    folio: col(/^folio|factura|nota|documento|remision/),
    cliente: col(/agente|cliente/),
    subtotal: col(/subtotal|sub total/),
    iva: col(/^iva|impuesto/),
    total: col(/^total|importe|monto/),
    estado: col(/estado|estatus|status/),
    cancelado: col(/cancelad/),
    tipo: col(/^tipo/),
    formato: "dmy",
  };
  if (m.fecha < 0) {
    const ancho = Math.max(0, ...filas.slice(0, 40).map((f) => (f || []).length));
    for (let c = 0; c < ancho; c++) {
      if (filas.slice(m.fila0, m.fila0 + 20).filter((f) => parseFechaBanco((f || [])[c])).length >= 3) { m.fecha = c; break; }
    }
  }
  return m;
}

// Filas de la hoja -> ventas + cuántos renglones se ignoraron (sin fecha válida o sin importe).
export function filasAVentas(filas, mapeo) {
  const ventas = [];
  let descartadas = 0;
  const celda = (f, i) => (i == null || i < 0 ? undefined : (f || [])[i]);
  const txt = (f, i) => { const v = celda(f, i); return v == null ? "" : String(v).replace(/\s+/g, " ").trim(); };
  for (let r = mapeo.fila0 || 0; r < filas.length; r++) {
    const f = filas[r] || [];
    if (!f.some((c) => c !== "" && c != null)) continue;
    const fecha = parseFechaBanco(celda(f, mapeo.fecha), mapeo.formato);
    const sub = parseMonto(celda(f, mapeo.subtotal));
    const iva = parseMonto(celda(f, mapeo.iva));
    let total = parseMonto(celda(f, mapeo.total));
    if (total == null && sub != null) total = sub + (iva || 0);
    if (!fecha || total == null || total === 0) { descartadas++; continue; }
    const marca = txt(f, mapeo.cancelado).toLowerCase();
    const cancelada = (marca !== "" && marca !== "0" && marca !== "no" && marca !== "false") || /cancel/i.test(txt(f, mapeo.estado));
    const estado = cancelada ? "Cancelada" : txt(f, mapeo.estado).slice(0, 30);
    ventas.push({
      fecha,
      folio: txt(f, mapeo.folio).slice(0, 40),
      cliente: txt(f, mapeo.cliente).toUpperCase().slice(0, 120),
      subtotal: sub == null ? null : r2(sub),
      iva: iva == null ? null : r2(iva),
      total: r2(total),
      estado,
      cancelada,
      tipo: txt(f, mapeo.tipo).toUpperCase().slice(0, 30),
      ord: r,
    });
  }
  return { ventas, descartadas };
}

// Dos ventas son la misma si coinciden folio, fecha, cliente e importe. Renglones idénticos dentro de un mismo archivo se distinguen por repetición.
const base = (v) => [normTxt(v.folio), v.fecha, normTxt(v.cliente), r2(v.total)].join("|");
function clavesConRep(lista) {
  const cuenta = new Map();
  return lista.map((v) => { const b = base(v); const n = cuenta.get(b) || 0; cuenta.set(b, n + 1); return `${b}|${n}`; });
}
export function separarNuevasVentas(importadas, existentes) {
  const ya = new Set(clavesConRep(existentes));
  const claves = clavesConRep(importadas);
  const nuevas = [], repetidas = [];
  importadas.forEach((v, i) => (ya.has(claves[i]) ? repetidas : nuevas).push(v));
  return { nuevas, repetidas };
}

export const totalVentas = (ventas) => r2(ventas.filter((v) => !v.cancelada).reduce((s, v) => s + (Number(v.total) || 0), 0));
