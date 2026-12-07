// Puente para que Administración › Tesorería reuse la tabla de efectivo del arqueo (definida en App.jsx)
// sin importar App.jsx (evita un import circular). App.jsx la registra al cargar.
let reg = null;
export const registrarArqueo = (r) => { reg = r; };
export const getArqueo = () => reg;
