// Reconocimiento facial en el navegador (biblioteca @vladmandic/face-api, servida desde /rostro).
// Aquí solo se detecta la cara y se convierte en 128 números; la comparación la hace el servidor.
let carga = null;

function cargarScript(src) {
  return new Promise((ok, mal) => {
    if (window.faceapi) return ok();
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => (window.faceapi ? ok() : mal(new Error("sin biblioteca")));
    s.onerror = () => { s.remove(); mal(new Error("sin biblioteca")); };
    document.head.appendChild(s);
  });
}

export function cargarRostro() {
  if (!carga) {
    carga = (async () => {
      try { await cargarScript("/rostro/face-api.js"); }
      catch { throw new Error("Falta instalar el reconocimiento facial en la plataforma (npm install @vladmandic/face-api en la carpeta frontend)."); }
      const f = window.faceapi;
      try { await f.tf.setBackend("webgl"); } catch { /* sin tarjeta gráfica: más lento, pero funciona */ }
      await f.tf.ready();
      await Promise.all([f.nets.tinyFaceDetector.loadFromUri("/rostro"), f.nets.faceLandmark68Net.loadFromUri("/rostro"), f.nets.faceRecognitionNet.loadFromUri("/rostro")]);
      return f;
    })().catch((e) => { carga = null; throw e; });
  }
  return carga;
}

const opciones = (f) => new f.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });

let lienzo = null;
function brillo(video) {
  lienzo = lienzo || document.createElement("canvas");
  lienzo.width = 32; lienzo.height = 24;
  const c = lienzo.getContext("2d", { willReadFrequently: true });
  c.drawImage(video, 0, 0, 32, 24);
  const p = c.getImageData(0, 0, 32, 24).data;
  let t = 0;
  for (let i = 0; i < p.length; i += 4) t += 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
  return t / (p.length / 4);
}

// Hacia dónde mira: 0.5 = de frente. La persona que gira a SU izquierda acerca la nariz al lado derecho de la
// imagen de la cámara (sube el valor); a su derecha, al revés.
export function giroDe(puntos) {
  const izq = puntos[0].x, der = puntos[16].x, nariz = puntos[30].x;
  return der === izq ? 0.5 : (nariz - izq) / (der - izq);
}

// Lee un cuadro del video: { aviso } si algo impide usarlo, o { giro } con la dirección de la cara.
export async function leerCuadro(f, video) {
  if (brillo(video) < 45) return { aviso: "Hay poca luz. Busca un lugar más iluminado." };
  const caras = await f.detectAllFaces(video, opciones(f)).withFaceLandmarks();
  if (!caras.length) return { aviso: "Pon tu cara dentro del óvalo.", sinCara: true };
  const area = (c) => c.detection.box.width * c.detection.box.height;
  caras.sort((a, b) => area(b) - area(a));
  if (caras[1] && area(caras[1]) > area(caras[0]) * 0.35) return { aviso: "Solo debe verse una persona." };
  if (caras[0].detection.box.width < video.videoWidth * 0.2) return { aviso: "Acércate un poco más." };
  return { giro: giroDe(caras[0].landmarks.positions) };
}

export async function descriptorDe(f, video) {
  const c = await f.detectSingleFace(video, opciones(f)).withFaceLandmarks().withFaceDescriptor();
  return c ? Array.from(c.descriptor) : null;
}
