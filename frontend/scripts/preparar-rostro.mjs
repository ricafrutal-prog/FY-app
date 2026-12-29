// Copia a public/rostro la biblioteca de reconocimiento facial y sus modelos (paquete @vladmandic/face-api),
// para que los sirva la propia plataforma y no un sitio externo. Corre solo antes de "dev" y de "build".
// Si el paquete no está instalado, avisa y sigue: solo deja de funcionar el checador por rostro.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const origen = path.join(raiz, "node_modules", "@vladmandic", "face-api");
const destino = path.join(raiz, "public", "rostro");
const MODELOS = ["tiny_face_detector_model", "face_landmark_68_model", "face_recognition_model"];

try {
  const biblioteca = path.join(origen, "dist", "face-api.js");
  if (!fs.existsSync(biblioteca)) {
    console.warn('⚠️  Checador por rostro: falta instalar la biblioteca. En la carpeta frontend corre: npm install @vladmandic/face-api');
  } else {
    fs.mkdirSync(destino, { recursive: true });
    fs.copyFileSync(biblioteca, path.join(destino, "face-api.js"));
    const archivos = fs.readdirSync(path.join(origen, "model")).filter((f) => MODELOS.some((m) => f.startsWith(m)));
    for (const f of archivos) fs.copyFileSync(path.join(origen, "model", f), path.join(destino, f));
    const faltan = MODELOS.filter((m) => !archivos.some((f) => f.startsWith(m)));
    if (faltan.length) console.warn(`⚠️  Checador por rostro: faltan modelos (${faltan.join(", ")}).`);
    else console.log("Checador por rostro: biblioteca y modelos listos.");
  }
} catch (e) {
  console.warn("⚠️  Checador por rostro: no se pudieron copiar los archivos:", e.message);
}
