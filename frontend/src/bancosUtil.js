// Bancos — funciones puras para importar estados de cuenta (Excel / CSV) y llevar los saldos.
//
// Colecciones:
//   "bancos_cuentas":     { id, banco, nombre, saldoInicial, fechaSaldo, mapeo, creadoEn, creadoPor }
//   "bancos_movimientos": un documento por cuenta y mes: { id: `${cuentaId}_AAAA-MM`, cuentaId, mes, movimientos: [...] }
//   movimiento: { id, fecha, concepto, referencia, ingreso, egreso, saldoBanco, categoria, subcategoria, detalle, nombre,
//                 origen: "importado" | "manual", creadoEn, creadoPor }

export const MESES_ES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

// Celda de fecha -> "AAAA-MM-DD" (o null). Acepta Date, número de serie de Excel y textos 15/03/2026, 15-mar-2026, 2026-03-15…
// formato "dmy" (día/mes/año, lo normal en México) o "mdy".
export function parseFechaBanco(v, formato = "dmy") {
  if (v == null || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null; // serie de Excel razonable (1954–2119)
    const f = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return iso(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
  }
  const t = String(v).trim().toLowerCase().replace(/\s+/g, " ");
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/. ]([a-záéíóú]{3,})\.?[-/. ,]*(?:de )?(\d{2,4})/);
  if (m) {
    const mes = MESES_ES[m[2].normalize("NFD").replace(/[̀-ͯ]/g, "").slice(0, 3)];
    if (mes) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], mes, +m[1]);
  }
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return formato === "mdy" ? iso(y, a, b) : iso(y, b, a);
  }
  return null;
}

// Celda de dinero -> número (o null si está vacía / no es número). "(1,234.50)" y "1,234.50-" son negativos.
export function parseMonto(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = String(v).trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (/-\s*$/.test(t)) { neg = true; t = t.replace(/-\s*$/, ""); }
  if (/^-/.test(t)) { neg = !neg; t = t.slice(1); }
  t = t.replace(/[^0-9.,]/g, "");
  if (!t) return null;
  // Coma como miles (1,234.50). Si solo hay coma con 1-2 decimales, es decimal (1234,50).
  if (/,\d{1,2}$/.test(t) && !t.includes(".")) t = t.replace(",", ".");
  t = t.replace(/,/g, "");
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Intenta adivinar en qué renglón están los encabezados y qué columna es cada cosa.
export function adivinarMapeo(filas) {
  let hdr = -1;
  for (let i = 0; i < Math.min(filas.length, 30); i++) {
    const celdas = (filas[i] || []).map(norm);
    const claves = celdas.filter((c) => /fecha|descrip|concepto|detalle|movimiento|cargo|abono|retiro|deposito|saldo|importe|monto|referencia/.test(c)).length;
    if (claves >= 3) { hdr = i; break; }
  }
  const enc = hdr >= 0 ? (filas[hdr] || []).map(norm) : [];
  const col = (re) => enc.findIndex((c) => re.test(c));
  const m = {
    hdr,
    fila0: hdr >= 0 ? hdr + 1 : 0,
    fecha: col(/^fecha|fecha (de )?(operacion|movimiento)|^dia/),
    concepto: col(/descrip|concepto|detalle|movimiento|leyenda/),
    referencia: col(/referencia|folio|clave|no\. ?de|num/),
    ingreso: col(/abono|deposito|ingreso|credito|entrada/),
    egreso: col(/cargo|retiro|egreso|debito|salida/),
    monto: -1,
    saldo: col(/saldo/),
    formato: "dmy",
  };
  if (m.ingreso < 0 && m.egreso < 0) m.monto = col(/importe|monto|cantidad/);
  // Sin encabezados claros: la primera columna con fechas es la fecha.
  if (m.fecha < 0) {
    const ancho = Math.max(0, ...filas.slice(0, 40).map((f) => (f || []).length));
    for (let c = 0; c < ancho; c++) {
      const buenas = filas.slice(m.fila0, m.fila0 + 20).filter((f) => parseFechaBanco((f || [])[c]) ).length;
      if (buenas >= 3) { m.fecha = c; break; }
    }
  }
  return m;
}

// Celda de hora -> "HH:MM:SS" (o ""). Acepta Date, fracción de día de Excel y textos "18:16:52".
export function horaDe(v) {
  const p = (n) => String(n).padStart(2, "0");
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${p(v.getHours())}:${p(v.getMinutes())}:${p(v.getSeconds())}`;
  if (typeof v === "number" && v >= 0) { const t = Math.round((v - Math.floor(v)) * 86400); return `${p(Math.floor(t / 3600) % 24)}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}`; }
  const m = String(v ?? "").match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? `${p(+m[1])}:${m[2]}:${m[3] || "00"}` : "";
}

// Reconoce solo el estado de cuenta tal como lo baja el banco (Fecha, Cargos, Abonos, Saldo, Recibo): la descripción NO se usa.
// Devuelve el mapeo listo, o null si el archivo no trae esas columnas (entonces se elige a mano).
export function mapeoAuto(filas) {
  for (let i = 0; i < Math.min(filas.length, 60); i++) {
    const enc = (filas[i] || []).map(norm);
    const col = (re) => enc.findIndex((c) => re.test(c));
    const fecha = col(/^fecha/), egreso = col(/^cargo/), ingreso = col(/^abono/);
    if (fecha < 0 || egreso < 0 || ingreso < 0) continue;
    return { hdr: i, fila0: i + 1, fecha, concepto: -1, referencia: col(/recibo|folio|referencia/), hora: col(/^hora/), ingreso, egreso, monto: -1, saldo: col(/^saldo/), formato: "dmy" };
  }
  return null;
}

// Filas de la hoja -> movimientos + las filas que se descartaron (sin fecha válida o sin monto).
export function filasAMovimientos(filas, mapeo) {
  const movs = [];
  let descartadas = 0;
  const celda = (f, i) => (i == null || i < 0 ? undefined : (f || [])[i]);
  for (let r = mapeo.fila0 || 0; r < filas.length; r++) {
    const f = filas[r] || [];
    if (!f.some((c) => c !== "" && c != null)) continue; // renglón vacío
    const fecha = parseFechaBanco(celda(f, mapeo.fecha), mapeo.formato);
    let ingreso = 0, egreso = 0;
    if (mapeo.monto >= 0) {
      const n = parseMonto(celda(f, mapeo.monto));
      if (n != null) { if (n >= 0) ingreso = n; else egreso = -n; }
      else ingreso = egreso = NaN;
    } else {
      const i = parseMonto(celda(f, mapeo.ingreso)), e = parseMonto(celda(f, mapeo.egreso));
      ingreso = Math.abs(i || 0); egreso = Math.abs(e || 0);
      if (i == null && e == null) ingreso = egreso = NaN;
    }
    if (!fecha || Number.isNaN(ingreso) || (ingreso === 0 && egreso === 0)) { descartadas++; continue; }
    const txt = (i) => { const v = celda(f, i); return v == null ? "" : String(v).replace(/\s+/g, " ").trim(); };
    const saldo = parseMonto(celda(f, mapeo.saldo));
    movs.push({
      fecha,
      concepto: txt(mapeo.concepto).slice(0, 240),
      referencia: txt(mapeo.referencia).slice(0, 60),
      ingreso: redondear(ingreso), egreso: redondear(egreso),
      saldoBanco: saldo == null ? null : redondear(saldo),
      hora: mapeo.hora >= 0 ? horaDe(celda(f, mapeo.hora)) : "",
      ord: r,
    });
  }
  return { movs, descartadas };
}

// Dos movimientos son el mismo si coinciden fecha, concepto, referencia, montos y saldo. Si en un mismo estado de cuenta
// hay renglones idénticos (dos pagos iguales el mismo día), se distinguen por su número de repetición.
export const claveMovimiento = (m, rep = 0) => [m.fecha, norm(m.concepto), norm(m.referencia), redondear(m.ingreso), redondear(m.egreso), m.saldoBanco ?? "", rep].join("|");

// Clasifica cuáles de los movimientos importados ya existen en la cuenta (por ejemplo, estados de cuenta que se traslapan).
export function separarNuevos(importados, existentes) {
  const vistos = new Map();
  for (const m of existentes) { const k = claveMovimiento(m, 0).slice(0, -2); vistos.set(k, (vistos.get(k) || 0) + 1); }
  const contados = new Map();
  const nuevos = [], repetidos = [];
  for (const m of importados) {
    const base = claveMovimiento(m, 0).slice(0, -2);
    const n = (contados.get(base) || 0) + 1;
    contados.set(base, n);
    (n <= (vistos.get(base) || 0) ? repetidos : nuevos).push(m);
  }
  return { nuevos, repetidos };
}

export const mesDe = (fecha) => String(fecha).slice(0, 7);
export const idDocMes = (cuentaId, mes) => `${cuentaId}_${mes}`;

// Saldo de una cuenta: saldo inicial + ingresos − egresos de los movimientos desde la fecha del saldo inicial.
export function saldoCuenta(cuenta, movs) {
  const desde = cuenta.fechaSaldo || "";
  let s = Number(cuenta.saldoInicial) || 0;
  for (const m of movs) if (!desde || m.fecha >= desde) s += (Number(m.ingreso) || 0) - (Number(m.egreso) || 0);
  return redondear(s);
}
// Último saldo que informa el banco (el del último movimiento por fecha y orden del archivo).
export function ultimoSaldoBanco(movs) {
  let ult = null;
  for (const m of movs) {
    if (m.saldoBanco == null) continue;
    if (!ult || m.fecha > ult.fecha || (m.fecha === ult.fecha && (m.ord ?? 0) >= (ult.ord ?? 0))) ult = m;
  }
  return ult ? { saldo: ult.saldoBanco, fecha: ult.fecha } : null;
}
export const totalesMov = (movs) => ({
  ingresos: redondear(movs.reduce((s, m) => s + (Number(m.ingreso) || 0), 0)),
  egresos: redondear(movs.reduce((s, m) => s + (Number(m.egreso) || 0), 0)),
});
