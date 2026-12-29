// The 3D fly-through: three venues, one camera, driven by scroll.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SITE } from './content.js';

const $ = s => document.querySelector(s);
const host = $('#stage'), veil = $('#veil'), note = $('#load');
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
const small = matchMedia('(max-width:820px)').matches || matchMedia('(pointer:coarse)').matches;
const V = (x, y, z) => new T.Vector3(x, y, z);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const time = { value: 0 };

/* ---------- Camera route. p = progress through the section, at = camera, to = look-at, side = push the subject right on wide screens ---------- */
const ROUTE = {
  weddings: [
    { p: 0,   at: [0, 1.62, -10.6], to: [0, 1.75, -4],  side: .17 },
    { p: .16, at: [0, 1.62, -9.2],  to: [0, 1.7, -3],   side: .15 },
    { p: .34, at: [0, 1.6, -4.9],   to: [0, 1.5, 3],    side: .02 },
    { p: .5,  at: [0, 1.5, -2.9],   to: [0, 1.6, 4],    side: .17 },
    { p: .68, at: [1.9, 1.45, .3],  to: [0, 1.5, 4.2],  side: .17 },
    { p: .82, at: [1.3, 1.6, 1.9],  to: [0, 1.4, 4.2],  side: .12 },
    { p: .93, at: [.1, 1.95, 3.1],  to: [0, 1.75, 6],   side: 0 },
    { p: 1,   at: [0, 1.9, 4.7],    to: [0, 1.85, 7],   side: 0 }
  ],
  concerts: [
    { p: 0,   at: [0, 5, 84],       to: [0, 8, 0],      side: 0 },
    { p: .26, at: [-9, 4.6, 62],    to: [0, 9, 0],      side: .15 },
    { p: .5,  at: [-12, 7, 44],     to: [0, 7, 2],      side: .19 },
    { p: .7,  at: [-3, 6, 36],      to: [0, 7, 0],      side: .2 },
    { p: .86, at: [0, 6.4, 19],     to: [0, 7.4, 0],    side: 0 },
    { p: 1,   at: [0, 7.5, 1.6],    to: [0, 7.5, -4],   side: 0 }
  ],
  corporate: [
    { p: 0,   at: [10.6, 5, 0],     to: [-12, 5, 0],    side: 0 },
    { p: .28, at: [7.8, 3.3, .5], to: [-9, 4.5, 3.4], side: .14 },
    { p: .56, at: [1.8, 2.1, -2.8], to: [-6, 4.3, 7],   side: .14 },
    { p: .82, at: [-4.6, 2.2, -2.6],to: [6, 4.4, 7],    side: .12 },
    { p: 1,   at: [-9.6, 3.4, 0],   to: [10, 4.6, 0],   side: 0 }
  ]
};
for (const k in ROUTE) {
  const r = ROUTE[k];
  r.at = new T.CatmullRomCurve3(r.map(f => V(...f.at)), false, 'centripetal');
  r.to = new T.CatmullRomCurve3(r.map(f => V(...f.to)), false, 'centripetal');
}
function pose(k, p, at, to) {
  const r = ROUTE[k]; let i = 0;
  while (i < r.length - 2 && p > r[i + 1].p) i++;
  const f = clamp((p - r[i].p) / (r[i + 1].p - r[i].p)), u = (i + f) / (r.length - 1);
  r.at.getPoint(u, at); r.to.getPoint(u, to);
  return T.MathUtils.lerp(r[i].side, r[i + 1].side, smooth(f));
}

/* ---------- Shared look ---------- */
// Pull model colours towards silver so three different models read as one world.
function silver(mat, keep, trim) {
  mat.onBeforeCompile = s => {
    if (trim) {                                                      // branches that would poke through the drapes
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec3 wp;\nvoid main() {').replace('#include <project_vertex>', '#include <project_vertex>\nwp=(modelMatrix*vec4(transformed,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying vec3 wp;\nvoid main() {\nif(abs(wp.x)<2.&&wp.z<5.75&&wp.y<3.2) discard;');
    }
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>',
      `#include <map_fragment>
       diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(.3,.59,.11))) * vec3(.97,1.,1.04), diffuseColor.rgb, ${keep.toFixed(2)});`);
  };
  mat.customProgramCacheKey = () => 'silver' + keep + !!trim;
}
// Moving silver ribbons with the studio name, used on every LED surface.
const words = (() => {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256;
  const t = new T.CanvasTexture(c), g = c.getContext('2d');
  const draw = () => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 256); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let s = 190; do g.font = `400 ${s -= 6}px "Tenor Sans", Optima, serif`; while (g.measureText(SITE.name).width > 900);
    g.fillText(SITE.name, 512, 136); t.needsUpdate = true;
  };
  draw(); document.fonts?.load('100px "Tenor Sans"').then(draw).catch(() => {});
  t.wrapS = T.ClampToEdgeWrapping; return t;
})();
function led({ coord = 'vec2(uv.x,1.-uv.y)', aspect = 1, repeat = 1, text = 1, gain = 1 }) {
  return new T.ShaderMaterial({
    side: T.DoubleSide, uniforms: { t: time, words: { value: words } },
    vertexShader: `varying vec2 q; void main(){ vec3 P=(modelMatrix*vec4(position,1.)).xyz; q=${coord}; gl_Position=projectionMatrix*viewMatrix*vec4(P,1.); }`,
    fragmentShader: `uniform float t; uniform sampler2D words; varying vec2 q;
      float band(vec2 p,float k,float s,float w){ float y=.5+.23*sin(p.x*k+t*s)+.11*sin(p.x*k*2.3-t*s*1.4+k); float d=abs(p.y-y); return w/(d+w*1.2); }
      void main(){
        vec2 p=vec2(q.x*${aspect.toFixed(2)},q.y); float v=0.;
        for(int i=0;i<7;i++){ float f=float(i); v+=band(p,.8+f*.17,.22+f*.035,.006+.004*f)*(.5-.04*f); }
        vec2 g=fract(p*vec2(${(small ? 26 : 44).toFixed(1)})); float px=smoothstep(.5,.2,length(g-.5));
        vec3 c=mix(vec3(.05,.055,.06),vec3(.82,.87,.92),clamp(v*.42,0.,1.))*mix(.72,1.12,px);
        ${text ? `vec2 w=vec2((${repeat > 1 ? `fract(q.x*${repeat.toFixed(1)})` : 'q.x'}-.5)*${(aspect / repeat / 1.9).toFixed(3)}+.5,(q.y-.5)*2.1+.5);
        float m=(w.x>0.&&w.x<1.&&w.y>0.&&w.y<1.)?texture2D(words,w).r:0.; c=mix(c*(1.-.35*m),vec3(1.15),m);` : ''}
        gl_FragColor=vec4(c*${gain.toFixed(2)},1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
}
// Simple standing figure, used for crowds.
function figure(arms) {
  const pts = [[0, 0], [.09, 0], [.12, .5], [.16, .88], [.145, 1.08], [.205, 1.32], [.19, 1.42], [.065, 1.48], [.055, 1.54], [.09, 1.58], [.102, 1.65], [.09, 1.74], [.05, 1.8], [0, 1.82]].map(a => new T.Vector2(...a));
  const g = new T.LatheGeometry(pts, small ? 6 : 9); g.scale(1, 1, .7);
  if (!arms) return g;
  const parts = [g]; for (const d of [-1, 1]) parts.push(new T.CylinderGeometry(.022, .045, .62, 5).translate(0, .31, 0).rotateZ(-d * .32).rotateX(-.25).translate(d * .19, 1.34, 0));
  return mergeGeometries(parts);
}
function rng(s) { return () => (s = Math.imul(s ^ s >>> 15, 1 | s) + 0x6d2b79f5 | 0, ((s ^ s >>> 14) >>> 0) / 4294967296); }

/* ---------- Venues ---------- */
const BUILD = {
  weddings(g) {
    const s = new T.Scene(); s.background = new T.Color('#1b1e22'); s.fog = new T.Fog('#1b1e22', 9, 34); s.add(g);
    g.traverse(o => { if (!o.isMesh) return; const m = o.material, n = m.name;
      if (/Glass|Lantern|Candle/i.test(n) && m.emissiveMap) m.emissiveIntensity = 1.6;
      if (/LS_MAT|TLS_MAT/.test(n)) { m.emissiveIntensity = 5; }
      if (/bulb/.test(n)) { m.emissive.set('#ffe9cf'); m.emissiveIntensity = 2.4; }
      if (/Candle_mat/.test(n)) m.emissiveIntensity = .5;
      if (/Tree_L|Bush|Grass|Ground|Flowerbed|Fern/.test(n)) silver(m, .16); else silver(m, /Lantern|Glass|LS_MAT/.test(n) ? .7 : .42, /CBT/.test(n));
      m.side = T.DoubleSide; if (m.map) m.map.anisotropy = 4;
    });
    s.add(new T.HemisphereLight('#b9c4d2', '#23262a', .75));
    const moon = new T.DirectionalLight('#cfdbe8', 1.25); moon.position.set(-5, 7, -8); s.add(moon);
    const key = new T.SpotLight('#fff1de', 17, 14, .62, .8, 1.7); key.position.set(0, 4.6, -1.4); key.target.position.set(0, 1.3, 4.6); s.add(key, key.target);
    for (const [x, z, i] of [[-1.1, -4.6, 3], [1.1, -4.6, 3], [0, -1, 2.2], [0, 4.4, 1.1]]) { const l = new T.PointLight('#ffdcb4', i, 5, 1.8); l.position.set(x, 1.5, z); s.add(l); }
    return s;
  },

  concerts(g) {
    const s = new T.Scene(); s.background = new T.Color('#121315'); s.fog = new T.Fog('#121315', 40, 175); s.add(g);
    const mat = (c, r = .8, m = .1) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m, flatShading: true, side: T.DoubleSide });
    let bowl;
    g.updateMatrixWorld(true);
    g.traverse(o => { const n = o.material?.name;
      if (n === 'bowl') { o.material = mat('#41464c', .95, 0); bowl = o; }
      if (n === 'stage') o.material = mat('#565c63', .55, .45);
      if (n === 'barrier') o.material = mat('#6d747b', .5, .5);
      if (n === 'ring') o.material = new T.MeshBasicMaterial({ color: '#dfe5ea', side: T.DoubleSide });
      if (n === 'screen') o.material = led({ coord: 'vec2((P.x+5.9)/11.8,(P.y-3.2)/6.6)', aspect: 1.79, repeat: 1, text: 1, gain: 1.05 });
      if (o.isLineSegments) o.material = new T.LineBasicMaterial({ color: '#cfd5db', transparent: true, opacity: n === 'lines_bowl' ? .16 : .3 });
    });
    const floor = new T.Mesh(new T.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), mat('#25282b', .7, .2)); floor.position.y = -.05; s.add(floor);
    s.add(new T.HemisphereLight('#aab4bf', '#1a1c1e', .5));
    const wash = new T.PointLight('#eaf1f8', 1500, 90, 1.6); wash.position.set(0, 24, 22); s.add(wash);
    const back = new T.PointLight('#cdd8e4', 1500, 120, 1.7); back.position.set(0, 24, 58); s.add(back);

    const r = rng(7), M = new T.Matrix4(), Q = new T.Quaternion(), up = V(0, 1, 0);
    const N = small ? 1500 : 2600, skin = new T.MeshStandardMaterial({ color: '#33383d', roughness: .95 }), crowd = [figure(), figure(true)].map(f => new T.InstancedMesh(f, skin, N));
    let k = 0; const phones = [], path = Array.from({ length: 24 }, (_, i) => { const A = V(); pose('concerts', i / 23, A, V()); return A; });
    while (k < N) {
      const x = (r() - .5) * 50, z = 13 + r() * 58;
      if (Math.abs(x) < 9 && z < 37) continue;               // runway and its barricades
      if (z > 34 && z < 37.5 || z < 17) continue;
      if (Math.abs(x) > 12 && z > 60) continue;
      if (path.some(q => Math.hypot(q.x - x, q.z - z) < 3.8)) continue;   // keep the camera's way clear
      const h = .92 + r() * .16;
      const kind = r() < .42 ? 1 : 0; crowd[kind].setMatrixAt(crowd[kind].userData.n = (crowd[kind].userData.n ?? -1) + 1, M.compose(V(x, 0, z), Q.setFromAxisAngle(up, r() * .8 - .4), V(h, h, h))); k++;
      if (r() < .16) phones.push(x + .15, 1.9 + r() * .3, z - .2);
    }
    crowd.forEach(c => { c.count = c.userData.n + 1; s.add(c); });
    // People in the stands: lights scattered over the raked seating.
    const G = bowl.geometry, ix = G.index, pa = G.attributes.position, a = V(), b = V(), c = V(), n = V(), acc = []; let sum = 0;
    const at = (i, v) => v.fromBufferAttribute(pa, ix.getX(i)).applyMatrix4(bowl.matrixWorld);
    for (let i = 0; i < ix.count; i += 3) {
      at(i, a); at(i + 1, b); at(i + 2, c); n.copy(b).sub(a).cross(c.clone().sub(a)); const area = n.length() / 2; n.normalize();
      const y = Math.abs(n.y); if (area > 1.2 && y > .55 && y < .985 && a.y > 1) { sum += area; acc.push([sum, i]); }
    }
    const want = small ? 2200 : 6500;
    for (let j = 0; j < want && acc.length; j++) {
      const t = r() * sum; let lo = 0, hi = acc.length - 1; while (lo < hi) { const m = lo + hi >> 1; acc[m][0] < t ? lo = m + 1 : hi = m; }
      const i = acc[lo][1]; at(i, a); at(i + 1, b); at(i + 2, c); let u = r(), v = r(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      a.addScaledVector(b.sub(a.clone()), u); a.addScaledVector(c.sub(at(i, n)), v); phones.push(a.x, a.y + 1, a.z);
    }
    const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.Float32BufferAttribute(phones, 3));
    pg.setAttribute('seed', new T.Float32BufferAttribute(phones.filter((_, i) => i % 3 === 0).map(() => r()), 1));
    s.add(new T.Points(pg, new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { t: time, dpr: { value: Math.min(devicePixelRatio, 2) } },
      vertexShader: `attribute float seed; uniform float t,dpr; varying float a; void main(){ vec4 m=modelViewMatrix*vec4(position,1.); a=(.25+.75*pow(.5+.5*sin(t*(.5+seed*1.4)+seed*40.),3.))*step(.25,seed); gl_PointSize=clamp(70./-m.z,1.2,7.)*dpr; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `varying float a; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(.86,.92,1.,a*smoothstep(.5,.05,d)); }` })));

    // Moving beams from the top truss.
    const beams = new T.Group(), L = 46, cone = new T.CylinderGeometry(.12, 2.1, L, 24, 1, true).translate(0, -L / 2, 0);
    const bm = new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
      vertexShader: `varying float h; varying vec3 n,e; void main(){ h=uv.y; vec4 m=modelViewMatrix*vec4(position,1.); n=normalize(normalMatrix*normal); e=normalize(-m.xyz); gl_Position=projectionMatrix*m; }`,
      fragmentShader: `varying float h; varying vec3 n,e; void main(){ float f=pow(abs(dot(n,e)),2.4); gl_FragColor=vec4(.82,.9,1.,f*pow(h,2.2)*.34); }` });
    for (let i = 0; i < 12; i++) { const m = new T.Mesh(cone, bm); const u = i % 6 - 2.5; m.position.set(u * 2.5 + (i > 5 ? (u < 0 ? -7 : 7) : 0), i > 5 ? 19 : 15, i > 5 ? 3 : 1.5); m.userData = { u, i }; beams.add(m); }
    s.add(beams);
    s.userData.tick = t => beams.children.forEach(m => { const { u, i } = m.userData; m.rotation.set(-1.02 - .22 * Math.sin(t * .35 + i * .5), 0, u * .15 + .3 * Math.sin(t * .27 + i * .9)); });
    s.userData.tick(0);
    return s;
  },

  corporate(g) {
    const s = new T.Scene(); s.background = new T.Color('#17181a'); s.add(g);
    const mirror = new T.Group(); mirror.scale.y = -1;
    g.updateMatrixWorld(true);
    const lits = [];
    g.traverse(o => { if (!o.isMesh) return; const n = o.material.name; o.material = o.material.clone(); o.material.side = T.DoubleSide;
      if (/^LED_22/.test(n)) { o.material = led({ aspect: 15.33, repeat: 4 }); lits.push(o); }
      else if (/^DISPLAY/.test(n)) { o.material = led({ aspect: .51, text: 0, gain: 1.05 }); lits.push(o); }
      else if (n === 'Boden') { o.material = new T.MeshStandardMaterial({ color: '#1c1e20', roughness: .45, metalness: .3, transparent: true, opacity: .58 }); }
      else { silver(o.material, 0); if (/Pult/.test(n)) { o.material.color.set('#55595e'); o.material.emissive.set('#000'); } if (/Linse/.test(n)) { o.material.emissive = new T.Color('#eef4fa'); o.material.emissiveIntensity = 1.6; } if (/Halle|Blackout/.test(n)) o.material.color.set('#222427'); if (/Truss/.test(n)) { o.material.metalness = .3; o.material.roughness = .5; } }
    });
    for (const o of lits) { const c = new T.Mesh(o.geometry, o.material); c.matrixAutoUpdate = false; c.matrix.copy(o.matrixWorld); mirror.add(c); }
    s.add(mirror);
    s.add(new T.HemisphereLight('#c3ccd6', '#3a3e43', .9));
    for (const [x, z] of [[-6, 0], [6, 0]]) { const l = new T.PointLight('#e6eef6', 60, 22, 1.6); l.position.set(x, 6.4, z); s.add(l); }
    const r = rng(21), M = new T.Matrix4(), Q = new T.Quaternion(), spots = [];
    const free = (x, z) => Math.abs(x) < 10.4 && Math.abs(z) < 6.4 && !(x > 6.4 && Math.abs(z) < 4.6) && !(x < -5.4 && x > -8.4 && Math.abs(z) < 2.4)
      && [0, .15, .28, .4, .56, .7, .82, .92, 1].every(p => { const A = V(), B = V(); pose('corporate', p, A, B); return Math.hypot(A.x - x, A.z - z) > 1.5; }) && spots.every(q => Math.hypot(q[0] - x, q[1] - z) > .75);
    for (let i = 0; i < 900 && spots.length < 34; i++) { const x = (r() - .5) * 21, z = (r() - .5) * 13; if (free(x, z)) spots.push([x, z]); }
    const people = new T.InstancedMesh(figure(), new T.MeshStandardMaterial({ color: '#3a3f45', roughness: .8 }), spots.length);
    spots.forEach(([x, z], i) => { const h = .94 + r() * .14; people.setMatrixAt(i, M.compose(V(x, 0, z), Q.setFromAxisAngle(V(0, 1, 0), r() * 6.28), V(h, h, h))); });
    s.add(people);
    return s;
  }
};

/* ---------- Renderer ---------- */
let gl;
try { gl = new T.WebGLRenderer({ antialias: small, powerPreference: 'high-performance' }); } catch { note.textContent = '3D is switched off in this browser, so you are seeing a still.'; }
if (gl) start();

function start() {
  gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.12;
  let dpr = Math.min(devicePixelRatio, small ? 1.4 : 1.75);
  host.append(gl.domElement);
  const cam = new T.PerspectiveCamera(46, 1, .05, 320), scenes = {}, at = V(), to = V();
  let composer, pass, bloom, W, H, active = 'weddings', shown = null, drawn = false;
  if (!small) {
    composer = new EffectComposer(gl, new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 }));
    pass = new RenderPass(new T.Scene(), cam); bloom = new UnrealBloomPass(new T.Vector2(4, 4), .3, .55, .82);
    composer.addPass(pass); composer.addPass(bloom); composer.addPass(new OutputPass());
  }
  const secs = Object.keys(ROUTE).map(k => ({ k, el: document.getElementById(k) }));
  function size() {
    W = host.clientWidth; H = host.clientHeight; gl.setPixelRatio(dpr); gl.setSize(W, H, false);
    if (composer) { composer.setPixelRatio(dpr); composer.setSize(W, H); bloom.setSize(W * dpr / 2, H * dpr / 2); }
    cam.aspect = W / H; cam.fov = cam.aspect < .8 ? 62 : cam.aspect < 1.3 ? 54 : 46;
    let y = 0; for (const s of secs) { s.y = s.el.offsetTop; s.h = s.el.offsetHeight; y = s.y + s.h; } secs.end = y;
    drawn = false;
  }
  addEventListener('resize', size); new ResizeObserver(size).observe(document.querySelector('main')); size();

  /* loading: first venue first, the others in the background */
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), BYTES = { weddings: small ? 7556717 : 9922769, concerts: 1601091, corporate: 336543 }, got = {};
  const FILE = { weddings: small ? 'wedding-lite' : 'wedding', concerts: 'concert', corporate: 'led' };
  const say = () => { const k = active; note.textContent = scenes[k] ? '' : `Opening the venue, ${Math.round(clamp((got[k] || 0) / BYTES[k]) * 100)}%`; };
  // Models are glTF kept as JSON, geometry inside and textures beside it. Unpack to binary here, then hand over to the loader.
  const PARTS = { wedding: 3, 'wedding-lite': 3 };   // big models are split into numbered text files, joined again on load
  async function fetchModel(k) {
    const f = FILE[k], n = PARTS[f], urls = n ? Array.from({ length: n }, (_, i) => `models/${f}-${i + 1}.txt`) : [`models/${f}.json`];
    const dec = new TextDecoder(); let txt = ''; got[k] = 0;
    for (const url of urls) {
      const r = await fetch(url); if (!r.ok) throw Error('HTTP ' + r.status);
      const rd = r.body.getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; got[k] += value.length; txt += dec.decode(value, { stream: true }); say(); }
    }
    const j = JSON.parse(txt), raw = atob(j.buffers[0].uri.split(',')[1]), bin = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
    delete j.buffers[0].uri;
    let head = new TextEncoder().encode(JSON.stringify(j)); const pad = (4 - head.length % 4) % 4;
    const out = new ArrayBuffer(28 + head.length + pad + bin.length), d = new DataView(out), u = new Uint8Array(out);
    [0x46546C67, 2, out.byteLength, head.length + pad, 0x4E4F534A].forEach((v, i) => d.setUint32(i * 4, v, true));
    u.set(head, 20); u.fill(32, 20 + head.length, 20 + head.length + pad);
    d.setUint32(20 + head.length + pad, bin.length, true); d.setUint32(24 + head.length + pad, 0x004E4942, true); u.set(bin, 28 + head.length + pad);
    return loader.parseAsync(out, 'models/');
  }
  const load = k => fetchModel(k).then(async m => {
    const s = BUILD[k](m.scene); try { await gl.compileAsync(s, cam); } catch {} scenes[k] = s; drawn = false; say();
  }).catch(e => { console.error(k, e); note.textContent = 'This venue could not load. Refresh the page to try again.'; });
  say(); load('weddings').then(() => load('corporate')).then(() => load('concerts'));

  /* scroll */
  let y = scrollY, px = 0, py = 0, mx = 0, my = 0;
  if (!small && !still) addEventListener('pointermove', e => { mx = e.clientX / innerWidth - .5; my = e.clientY / innerHeight - .5; });
  let last = performance.now(), slow = 0, seen = 0, lastY = -1;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.1, (now - last) / 1000), raw = now - last; last = now;
    const goal = scrollY; y = still || Math.abs(goal - y) > innerHeight * 3 ? goal : y + (goal - y) * (1 - Math.exp(-dt * 6.5));
    if (goal > secs.end || document.hidden) return;                 // page has scrolled past the 3D
    if (!still) time.value += dt;
    let cur = secs[0]; for (const s of secs) if (y >= s.y) cur = s;
    active = cur.k; const end = cur === secs[secs.length - 1] ? cur.h - innerHeight * .4 : cur.h, p = clamp((y - cur.y) / end);
    const s = scenes[active];
    let v = 0; for (const q of secs.slice(1)) v = Math.max(v, 1 - Math.abs(y - q.y) / (innerHeight * .3));
    v = smooth(clamp(v * 1.25)); if (!s && drawn) v = 1; veil.style.opacity = v.toFixed(3);
    if (!s) { say(); return; }
    if (still && drawn && y === lastY && shown === active) return; lastY = y;
    const wide = cam.aspect > 1.15, side = pose(active, p, at, to);
    px += (mx - px) * Math.min(1, dt * 3); py += (my - py) * Math.min(1, dt * 3);
    const far = at.distanceTo(to) * .035; cam.position.copy(at); cam.lookAt(to); cam.translateX(px * far * 1.6); cam.translateY(-py * far * .8);
    if (wide) cam.setViewOffset(W, H, -side * W, 0, W, H); else cam.setViewOffset(W, H, 0, side > .05 ? H * .11 : 0, W, H);
    s.userData.tick?.(time.value);
    if (composer) { pass.scene = s; composer.render(); } else gl.render(s, cam);
    if (!drawn) { drawn = true; host.classList.add('live'); } shown = active;
    // drop resolution if this device cannot keep up
    if (++seen > 40 && raw < 400) { slow = slow * .95 + raw * .05; if (slow > 27 && dpr > .8) { dpr = Math.max(.8, dpr * .85); seen = 0; slow = 0; size(); drawn = true; } }
  }
  requestAnimationFrame(frame);
  if (new URLSearchParams(location.search).has('debug')) window.__scene = { scenes, gl, cam, T };
}
