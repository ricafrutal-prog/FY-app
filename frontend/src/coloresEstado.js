import { useEffect, useState } from "react";

// Colores para los estados de Tesorería.
// El modo oscuro de la plataforma invierte los colores de toda la pantalla (invert + hue-rotate + contrast), y con ese
// filtro los amarillos y otros colores muy saturados no se pueden mostrar tal cual. Esta paleta trae solo colores que
// se ven IGUAL en modo claro y en oscuro; en oscuro se les aplica el filtro al revés para compensar (colorVisible).
export const PALETA_ESTADOS = [
  { nombre: "Rojo", hex: "#ee6363" }, { nombre: "Naranja", hex: "#ce7012" }, { nombre: "Amarillo", hex: "#9c7911" }, { nombre: "Oliva", hex: "#888811" },
  { nombre: "Lima", hex: "#529112" }, { nombre: "Verde", hex: "#12a55c" }, { nombre: "Turquesa", hex: "#119c79" }, { nombre: "Azul claro", hex: "#1198c5" },
  { nombre: "Azul", hex: "#318fed" }, { nombre: "Índigo", hex: "#6386ee" }, { nombre: "Morado", hex: "#ad6eed" }, { nombre: "Magenta", hex: "#cb63ee" },
  { nombre: "Rosa", hex: "#ed5aa3" }, { nombre: "Gris", hex: "#6B7280" }, { nombre: "Café", hex: "#8B5A2B" }, { nombre: "Oscuro", hex: "#374151" },
];

// Color que hay que pintar para que, después del filtro del modo oscuro, se vea el color elegido.
export const colorVisible = (hex, oscuro) => {
  if (!oscuro) return hex;
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return hex;
  const cl = (v) => Math.min(1, Math.max(0, v));
  const n = parseInt(m[1], 16);
  let c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  c = c.map((v) => cl((v - 0.5) / 0.85 + 0.5)); // deshace contrast(0.85)
  const H = [[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]]; // hue-rotate(180deg)
  c = H.map((r) => r[0] * c[0] + r[1] * c[1] + r[2] * c[2]);
  c = c.map((v) => cl(1 - v)); // deshace invert(1)
  return "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
};

// true cuando la plataforma está en modo oscuro (se actualiza solo al cambiar de tema).
export function useModoOscuro() {
  const leer = () => typeof document !== "undefined" && document.documentElement.classList.contains("fy-dark");
  const [oscuro, setOscuro] = useState(leer);
  useEffect(() => {
    const mo = new MutationObserver(() => setOscuro(leer()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    setOscuro(leer());
    return () => mo.disconnect();
  }, []);
  return oscuro;
}
