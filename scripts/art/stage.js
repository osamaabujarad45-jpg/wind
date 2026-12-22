// The studio: every object is lit by averaging many soft-shadowed lights (a sky dome plus one key light), which gives real
// contact shading and soft shadows without a path tracer. Runs in headless Chromium; see render.mjs.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { models, turning } from './models.js';

const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { map: { value: null }, k: { value: 1 } }, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
  vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: 'uniform sampler2D map; uniform float k; varying vec2 u; void main(){ gl_FragColor = texture2D(map, u) * k; }',
}));
const quadScene = new THREE.Scene(); quadScene.add(quad);
const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

// Khronos PBR Neutral: keeps a product's own colour, unlike filmic curves.
function neutral(c) {
  const start = 0.8 - 0.04, desaturation = 0.15;
  const x = Math.min(c[0], c[1], c[2]), off = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c = c.map(v => v - off);
  const peak = Math.max(...c);
  if (peak < start) return c;
  const d = 1 - start, np = 1 - d * d / (peak + d - start), g = 1 - 1 / (desaturation * (peak - np) + 1);
  return c.map(v => (v * np / peak) * (1 - g) + np * g);
}
const toSrgb = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

const views = { az: -36, el: 20, fov: 20 };

/** One transparent picture of `object`. `fit` = the share of the frame the object fills; `frame` fixes the framing for a turning set. */
export function shoot(object, { size = 256, scale = 2, samples = 72, view = {}, fit = 0.9, shadow = 0.34, spin = 0, frame = null, type = 'image/webp', quality = 0.9 } = {}) {
  const v = { ...views, ...view }, px = size * scale;
  const scene = new THREE.Scene(); scene.environment = environment; scene.environmentIntensity = 0.42;
  const holder = new THREE.Group(); holder.add(object); holder.rotation.y = spin; scene.add(holder);
  object.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder), mid = box.getCenter(new THREE.Vector3()), reach = box.getSize(new THREE.Vector3()).length() / 2;
  const camera = new THREE.PerspectiveCamera(v.fov, 1, 0.1, 200);
  const az = v.az * Math.PI / 180, el = v.el * Math.PI / 180, dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  // Fit by the projected points, twice: aim at their middle, then set the distance.
  const target = frame ? new THREE.Vector3(...frame.target) : mid.clone(); let distance = frame ? frame.distance : reach / Math.tan(v.fov * Math.PI / 360) * 1.3;
  const points = [], p = new THREE.Vector3();
  object.traverse(o => { if (!o.isMesh) return; const a = o.geometry.attributes.position, step = Math.max(1, Math.floor(a.count / 900)); for (let i = 0; i < a.count; i += step) points.push(p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld).clone()); });
  for (let pass = 0; pass < (frame ? 1 : 5); pass++) {
    camera.position.copy(target).addScaledVector(dir, distance); camera.lookAt(target); camera.updateMatrixWorld(true); camera.updateProjectionMatrix();
    if (frame) break;
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const q of points) { p.copy(q).project(camera); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const half = distance * Math.tan(v.fov * Math.PI / 360), e = camera.matrixWorld.elements;
    target.addScaledVector(new THREE.Vector3(e[0], e[1], e[2]), (x0 + x1) / 2 * half).addScaledVector(new THREE.Vector3(e[4], e[5], e[6]), (y0 + y1) / 2 * half);
    distance *= Math.max(x1 - x0, y1 - y0) / 2 / fit;
  }
  if (shadow > 0) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(reach * 8, reach * 8), new THREE.ShadowMaterial({ opacity: shadow, color: '#2A1608' }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = box.min.y - reach * 0.004; ground.receiveShadow = true;
    const spread = new THREE.Vector4(mid.x, mid.z, Math.max(box.max.x - box.min.x, 1e-3) / 2, Math.max(box.max.z - box.min.z, 1e-3) / 2);
    ground.material.onBeforeCompile = s => { // the shadow dies out before the edge of the picture
      s.uniforms.spread = { value: spread }; s.uniforms.frame = { value: new THREE.Vector2(px, px) };
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 vAt; void main() { vAt = (modelMatrix * vec4(position, 1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying vec3 vAt; uniform vec4 spread; uniform vec2 frame; void main() {')
        .replace(/gl_FragColor = vec4\(([^;]+)\);/, (_, a) => `gl_FragColor = vec4(${a}); { vec2 d = (vAt.xz - spread.xy) / spread.zw; gl_FragColor.a *= 1. - smoothstep(.85, 1.45, length(d)); vec2 e = min(gl_FragCoord.xy, frame - gl_FragCoord.xy) / frame; gl_FragColor.a *= smoothstep(0., .09, min(e.x, e.y)); }`);
    };
    scene.add(ground);
  }
  const sky = new THREE.HemisphereLight('#FFF6EA', '#D8B48E', 0.42); scene.add(sky);
  const light = new THREE.DirectionalLight('#FFFFFF', 1); light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024); light.shadow.radius = 2; light.shadow.normalBias = reach * 0.006; light.shadow.bias = -0.0006;
  const s = light.shadow.camera; s.left = s.bottom = -reach * 1.25; s.right = s.top = reach * 1.25; s.near = 0.1; s.far = reach * 8;
  light.target.position.copy(mid); scene.add(light, light.target);

  const one = new THREE.WebGLRenderTarget(px, px, { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace });
  const sum = new THREE.WebGLRenderTarget(px, px, { type: THREE.FloatType, depthBuffer: false, colorSpace: THREE.LinearSRGBColorSpace });
  renderer.setRenderTarget(sum); renderer.setClearColor(0, 0); renderer.clear();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const key = dir.clone().multiplyScalar(0.55).addScaledVector(right, -0.75).add(new THREE.Vector3(0, 1.05, 0)).normalize();
  for (let i = 0; i < samples; i++) {
    const u = halton(i + 1, 2), w = halton(i + 1, 3), isKey = i % 3 === 0;
    if (isKey) {
      light.color.set('#FFF1DC'); light.intensity = 1.55 * 3;
      light.position.copy(key).add(new THREE.Vector3(u - 0.5, (w - 0.5), halton(i + 1, 5) - 0.5).multiplyScalar(0.34)).normalize();
    } else {
      const r = Math.sqrt(u * 0.96), a = w * Math.PI * 2; light.color.set('#F4F1FF'); light.intensity = 1.25 * 1.5;
      light.position.set(r * Math.cos(a), Math.sqrt(1 - r * r), r * Math.sin(a));
    }
    light.position.multiplyScalar(reach * 4).add(mid);
    camera.setViewOffset(px, px, halton(i + 1, 5) - 0.5, halton(i + 1, 7) - 0.5, px, px);
    renderer.setRenderTarget(one); renderer.clear(); renderer.render(scene, camera);
    quad.material.uniforms.map.value = one.texture; quad.material.uniforms.k.value = 1 / samples;
    renderer.autoClear = false; renderer.setRenderTarget(sum); renderer.render(quadScene, quadCamera); renderer.autoClear = true;
  }
  const raw = new Float32Array(px * px * 4);
  renderer.readRenderTargetPixels(sum, 0, 0, px, px, raw); renderer.setRenderTarget(null);
  one.dispose(); sum.dispose(); scene.traverse(o => { o.geometry?.dispose?.(); }); light.shadow.map?.dispose();
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d'), out = g.createImageData(size, size), n = scale * scale;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, gr = 0, b = 0, a = 0;
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) { const k = ((px - 1 - (y * scale + j)) * px + x * scale + i) * 4; r += raw[k]; gr += raw[k + 1]; b += raw[k + 2]; a += raw[k + 3]; }
    const o = (y * size + x) * 4; a /= n; if (a < 0.004) continue;
    const c = neutral([r / n / a, gr / n / a, b / n / a]);
    for (let q = 0; q < 3; q++) out.data[o + q] = Math.round(255 * toSrgb(Math.min(1, Math.max(0, c[q]))));
    out.data[o + 3] = Math.round(255 * Math.min(1, a));
  }
  g.putImageData(out, 0, 0);
  return { url: canvas.toDataURL(type, quality), frame: { target: target.toArray(), distance } };
}

window.artNames = Object.keys(models);
window.art = (name, options = {}) => { const { view, shadow, ...object } = models[name](); return shoot(object.object, { view, ...(shadow === undefined ? {} : { shadow }), ...options }); };
/** Map vehicles: one picture per heading in a square grid, frame k = k x 360/frames degrees clockwise from the top of the map. */
window.artTurn = (name, { frames = 36, size = 96, samples = 36, el = 52 } = {}) => {
  const across = Math.ceil(Math.sqrt(frames)), canvas = document.createElement('canvas'); canvas.width = canvas.height = across * size;
  const g = canvas.getContext('2d'), box = new THREE.Box3().setFromObject(turning[name]()), mid = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  const frame = { target: [0, mid.y, 0], distance: Math.hypot(s.x, s.z) / 2 / Math.tan(views.fov * Math.PI / 360) / 0.94 }, pictures = [];
  for (let k = 0; k < frames; k++) {
    const inner = turning[name](); inner.position.set(-mid.x, 0, -mid.z);
    pictures.push(new Promise(done => { const i = new Image(); i.onload = () => { g.drawImage(i, k % across * size, Math.floor(k / across) * size); done(); }; i.src = shoot(inner, { size, samples, frame, view: { az: 0, el }, spin: Math.PI / 2 - k / frames * Math.PI * 2, shadow: 0.45, type: 'image/png' }).url; }));
  }
  return Promise.all(pictures).then(() => ({ url: canvas.toDataURL('image/webp', 0.88) }));
};
window.artReady = true;
