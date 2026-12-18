/** Há WebGL neste navegador? Sem ele a cena mostra o fallback em texto (spec 0018, R17). */
export function detectWebGL(): boolean {
  try {
    if (typeof window.WebGLRenderingContext === "undefined") return false;
    const canvas = document.createElement("canvas");
    return (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) !== null;
  } catch {
    return false;
  }
}
