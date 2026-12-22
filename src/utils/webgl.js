/**
 * Whether this browser can create a WebGL context. Used before requesting any
 * three.js chunk, so a browser without WebGL never downloads it.
 */
export function webglAvailable() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // free the probe context
    return true;
  } catch {
    return false;
  }
}
