import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function woodTex(base, dark, light, rep = 1) {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 520; i++) {
    let x = rnd() * 1024; g.strokeStyle = rnd() < .6 ? dark : light; g.globalAlpha = .08 + rnd() * .28; g.lineWidth = .5 + rnd() * 5;
    g.beginPath(); g.moveTo(x, 0); const ph = rnd() * 9;
    for (let y = 0; y <= 1024; y += 32) g.lineTo(x + Math.sin(y / 140 + ph + x / 200) * 12, y);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(rep * .16, rep * .07); t.offset.set(.5, .5); t.anisotropy = 8; return t;
}
const phys = o => new THREE.MeshPhysicalMaterial(o);
const walnut = phys({ map: woodTex('#4a220e', '#150803', '#9a5626'), roughness: .6, clearcoat: .25, clearcoatRoughness: .3, envMapIntensity: .12, specularIntensity: .3 });
const maple = phys({ map: woodTex('#8a4f22', '#4a2408', '#cf9150'), roughness: .4, clearcoat: .8, clearcoatRoughness: .15 });
const ebony = phys({ map: woodTex('#17100c', '#050303', '#3a2a1e'), roughness: .75, envMapIntensity: .15, specularIntensity: .25 });
const nickel = phys({ color: '#c4bba6', metalness: 1, roughness: .34 });
const ivory = phys({ color: '#dfcc9c', roughness: .42, clearcoat: .6 });
const pearl = phys({ color: '#f1f0ea', roughness: .18, metalness: .25, iridescence: 1, iridescenceIOR: 1.6, clearcoat: 1 });
const steel = phys({ color: '#e8e6df', metalness: 1, roughness: .3 });
const heel = phys({ map: woodTex('#6a2c10', '#2c1005', '#a85a26'), roughness: .45, clearcoat: .5, envMapIntensity: .2 });
const cream = phys({ color: '#e6d5a8', roughness: .4, clearcoat: .4, envMapIntensity: .3 });
const frets = phys({ color: '#d8cfae', metalness: .8, roughness: .35 });
const darkMetal = phys({ color: '#4a4945', metalness: .9, roughness: .42 });
const bronze = phys({ color: '#c8a362', metalness: 1, roughness: .35 });
const skin = phys({ color: '#cbb78f', roughness: .85 });

const loader = new THREE.TextureLoader();
const [headTex, skinTex, starTex] = await Promise.all(['art/peghead.jpg', 'art/skin.jpg', 'art/star.png'].map(u => loader.loadAsync(u)));
for (const t of [headTex, skinTex, starTex]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; }
export function createBanjo(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = .95;
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .7;
  const key = new THREE.DirectionalLight('#ffe2b8', 1.9); key.position.set(-9, 14, 16); key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -30, right: 30, top: 30, bottom: -40 }); key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 4; key.shadow.bias = -.0005; scene.add(key);
  const rim = new THREE.DirectionalLight('#9fc0ff', 1.1); rim.position.set(12, -2, 6); scene.add(rim);

  const banjo = new THREE.Group(); scene.add(banjo);
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; banjo.add(m); return m; };
  const rod = (a, b, rad, mat, seg = 16) => { const d = b.clone().sub(a), m = add(new THREE.CylinderGeometry(rad, rad, d.length(), seg), mat); m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); return m; };
  const slab = (shape, depth, mat, z, bevel = .09) => add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 48 }), mat, 0, 0, z);

  // peghead, traced from the photo: 120 photo pixels = 1 unit, origin at the middle of the nut
  const U = (px, py) => [(px - 1127) / 120, (886 - py) / 120];
  const outline = [[1048,878],[1040,800],[1015,732],[975,682],[948,640],[956,560],[964,480],[956,400],[935,300],[915,225],[914,150],[958,122],[1000,88],[1048,70],[1115,68],[1178,78],[1228,112],[1284,148],[1290,240],[1270,340],[1258,420],[1262,480],[1276,560],[1284,625],[1250,682],[1214,742],[1196,800],[1207,878]].map(p => U(...p));
  const sh = new THREE.Shape(); outline.forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y)); sh.closePath();
  slab(sh, .42, maple, -.52, .05);
  const face = new THREE.ShapeGeometry(sh), uv = face.attributes.uv, pos = face.attributes.position, [x0, y0] = U(900, 890), [x1, y1] = U(1295, 60);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) - x0) / (x1 - x0), (pos.getY(i) - y0) / (y1 - y0));
  add(face, new THREE.MeshBasicMaterial({ map: headTex, toneMapped: false, color: '#e4e0da' }), 0, 0, -.035);

  // neck: unbound ebony board, single dots
  const taper = (top, bottom, y0, y1) => { const sh = new THREE.Shape(); sh.moveTo(-top, y0); sh.lineTo(top, y0); sh.lineTo(bottom, y1); sh.lineTo(-bottom, y1); sh.closePath(); return sh; };
  slab(taper(.62, .9, .05, -18.5), .5, heel, -.75, .1);
  slab(taper(.66, .95, 0, -18.55), .12, ebony, -.12, .02);
  const fret = n => -26 * (1 - Math.pow(2, -n / 12)), half = y => .66 + .3 * (-y / 19);
  for (let n = 1; n <= 22; n++) if (fret(n) > -18.4) rod(V(-half(fret(n)), fret(n), .05), V(half(fret(n)), fret(n), .05), .038, frets);
  [5, 7, 10, 12, 17].forEach(n => add(new THREE.CylinderGeometry(.12, .12, .03, 32), pearl, 0, (fret(n) + fret(n - 1)) / 2, .035).rotation.x = Math.PI / 2);
  add(new THREE.BoxGeometry(1.36, .2, .2), ivory, 0, .08, .07);

  // cream buttons on the peghead, silver 5th peg. order 5,4,3,2,1
  const y5 = fret(4) - .1;
    const pegMeshes = [];
  const button = (x, y, side, i) => {
    rod(V(x, y, -.3), V(x + side * 1.2, y, -.3), .09, nickel);
    pegMeshes[i] = add(new RoundedBoxGeometry(.56, .82, .32, 5, .15), cream.clone(), x + side * 1.22, y, -.3);
    return V(x + side * 1.22, y, -.3);
  };
  const post = ([x, y]) => { add(new THREE.CylinderGeometry(.24, .24, .09, 32), nickel, x, y, .03).rotation.x = Math.PI / 2; rod(V(x, y, 0), V(x, y, .5), .1, nickel); add(new THREE.SphereGeometry(.11, 24, 16), nickel, x, y, .5); };
  const P4 = [U(1027,605), U(1005,290), U(1217,288), U(1213,603)];
  P4.forEach(post);
  const posts = [[-.55, y5], ...P4];
  const fifth = () => {
    rod(V(-.6, y5, -.1), V(-1.5, y5, -.1), .11, nickel); rod(V(-1.05, y5, -.1), V(-1.25, y5, -.1), .17, nickel);
    const k = add(new THREE.CylinderGeometry(.46, .46, .2, 48, 1, false, Math.PI, Math.PI), nickel.clone(), -1.55, y5, -.1); k.rotation.x = Math.PI / 2; pegMeshes[0] = k;
    add(new RoundedBoxGeometry(.24, .9, .2, 3, .08), nickel, -1.5, y5, -.1);
    return V(-1.75, y5, -.1);
  };
  const knobs = [fifth(), ...P4.map(([x, y], i) => button(x, y + (i === 0 || i === 3 ? .1 : -.25), x < 0 ? -1 : 1, i + 1))];

  // open-back pot, from the side photo: red-brown rim, plated tension ring, flat band, bent hooks into chrome shoes
  const cy = -24, ring = (rad, z0, z1, mat) => { const m = add(new THREE.CylinderGeometry(rad, rad, z0 - z1, 128, 1, true), mat, 0, cy, (z0 + z1) / 2); m.rotation.x = Math.PI / 2; return m; };
  const rimWood = phys({ map: woodTex('#7a3414', '#3a1406', '#b0602a'), roughness: .45, clearcoat: .6, clearcoatRoughness: .2, envMapIntensity: .25, side: THREE.DoubleSide });
  const plate = phys({ color: '#c9c3b2', metalness: 1, roughness: .3, side: THREE.DoubleSide });
  ring(5.5, -.5, -2.75, rimWood); ring(5.6, -.28, -1.02, plate); ring(5.56, -1.55, -1.9, plate);
  add(new THREE.CircleGeometry(5.45, 128), phys({ map: skinTex, roughness: .85, envMapIntensity: .15, specularIntensity: .2, color: '#cfc9bd' }), 0, cy, -.33);
  add(new THREE.TorusGeometry(5.52, .09, 20, 128), nickel, 0, cy, -.28); add(new THREE.TorusGeometry(5.68, .09, 16, 128), nickel, 0, cy, -.66); add(new THREE.TorusGeometry(5.5, .05, 12, 128), rimWood, 0, cy, -2.75);
  for (let i = 0; i < 24; i++) {
    const a = (i + .5) * Math.PI / 12, p = (rad, z) => V(rad * Math.cos(a), cy + rad * Math.sin(a), z);
    rod(p(5.48, -.16), p(5.82, -.24), .085, darkMetal); rod(p(5.82, -.22), p(5.86, -.72), .085, darkMetal); rod(p(5.86, -.72), p(5.76, -1.35), .062, darkMetal);
    for (let t = 0; t < 5; t++) rod(p(5.76, -1.36 - t * .07), p(5.76, -1.39 - t * .07), .085, darkMetal, 8);
    const shoe = add(new RoundedBoxGeometry(.4, .34, .66, 4, .14), nickel, ...p(5.68, -1.68).toArray()); shoe.rotation.z = a - Math.PI / 2;
    rod(p(5.78, -1.98), p(5.78, -2.28), .15, nickel, 6); rod(p(5.78, -2.28), p(5.78, -2.37), .1, nickel); add(new THREE.SphereGeometry(.11, 16, 12), nickel, ...p(5.78, -2.42).toArray());
  }
  // the hand-drawn star, lifted from the photo
  const sh2 = starTex.image.height / starTex.image.width;
  add(new THREE.PlaneGeometry(1.35, 1.35 * sh2), new THREE.MeshBasicMaterial({ map: starTex, transparent: true }), 0, -19.72, -.3).castShadow = false;
  // strap clip
  add(new THREE.TorusGeometry(.42, .07, 10, 32), nickel, -4.3, -20.1, -.5).scale.set(1.5, .7, 1);

  // thin three-footed bridge
  add(new THREE.BoxGeometry(2.1, .14, .12), maple, 0, -25, .36);
  [-.95, 0, .95].forEach(x => add(new THREE.BoxGeometry(.2, .14, .55), maple, x, -25, .03));
  // clamshell tailpiece reaching over the rim
  add(new RoundedBoxGeometry(1.25, 2.2, .3, 4, .08), nickel, 0, -29, .05);
  [-.42, .42].forEach(x => add(new RoundedBoxGeometry(.36, 1, .22, 3, .06), nickel, x, -27.6, .08));
  // navy strap with a red stripe
  const strap = new THREE.CatmullRomCurve3([[-3, -19.3, -.8], [-6.8, -20.2, -1.4], [-8.4, -24, -2], [-7.4, -29, -2], [-4.2, -31, -1.6], [-1.2, -30, -1]].map(p => V(...p)));
  const ribbon = (wid, color, dz) => { const p = [], n = 80; for (let i = 0; i <= n; i++) { const c = strap.getPoint(i / n), t = strap.getTangent(i / n), side = V(-t.y, t.x, 0).normalize().multiplyScalar(wid / 2); p.push(c.clone().add(side).setZ(c.z + dz), c.clone().sub(side).setZ(c.z + dz)); }
    const g = new THREE.BufferGeometry().setFromPoints(p), ix = []; for (let i = 0; i < n; i++) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } g.setIndex(ix); g.computeVertexNormals(); add(g, phys({ color, roughness: .95, side: THREE.DoubleSide, envMapIntensity: .2 })); };
  ribbon(1.1, '#18223f', 0); ribbon(.3, '#9c2a2c', .03);

  // strings
  const bx = [-.62, -.5, -.17, .17, .5], sb = [-.75, -.55, -.19, .19, .55];
  posts.forEach(([x, y], i) => {
    const rad = [.016, .042, .03, .022, .017][i], m = i === 1 ? bronze : steel;
    const nut = V(bx[i] * (i ? 1 : 1), i ? .1 : y5, i ? .22 : .28);
    if (i) rod(V(x, y, .45), nut, rad, m, 8);
    const bridge = V(sb[i] * 1.55, -25, .46);
    rod(nut, bridge, rad, m, 8);
    rod(bridge, V(sb[i] * .7, -27.5, .24), rad, m, 8);
  });

  // camera: three views, each fitted to whatever room the screen has
  const VIEWS = {
    pegs: { look: V(0, -.1, 0), dir: V(.09, -.24, 1), height: 15.2, width: 8.4, fov: 26 },
    full: { look: V(-.9, -11.9, 0), dir: V(.22, -.2, 1), height: 41.5, width: 17, fov: 30 },
    spin: { look: V(-.8, -22.6, -.8), dir: V(-.75, -.25, .75), height: 14, width: 12.5, fov: 26 },
  };
  const cam = new THREE.PerspectiveCamera(26, 1, .1, 500), look = V(0, -.1, 0), eye = V(0, 0, 40);
  let lit = '', view = 'pegs', yaw = 0, pitch = 0, w = 1, h = 1, moving = null, queued = false, onDraw = () => {};
  const goal = () => {
    const v = VIEWS[view], dir = v.dir.clone().normalize();
    if (view === 'spin') { const sph = new THREE.Spherical().setFromVector3(dir); sph.theta += yaw; sph.phi = THREE.MathUtils.clamp(sph.phi + pitch, .25, 2.9); dir.setFromSpherical(sph); }
    const span = Math.max(v.height, v.width * h / w), dist = span / 2 / Math.tan(v.fov * Math.PI / 360);
    return { look: v.look, pos: v.look.clone().addScaledVector(dir, dist), fov: v.fov };
  };
  let ready = false;
  const draw = now => {
    queued = false;
    if (!ready) return;
    const g = goal();
    let k = 1;
    if (moving) { k = Math.min(1, (now - moving.from) / 450); const e = 1 - Math.pow(1 - k, 3); look.lerpVectors(moving.look, g.look, e); eye.lerpVectors(moving.pos, g.pos, e); if (k === 1) moving = null; else invalidate(); }
    else { look.copy(g.look); eye.copy(g.pos); }
    cam.fov = g.fov; cam.aspect = w / h; cam.position.copy(eye); cam.lookAt(look); cam.updateProjectionMatrix();
    scene.updateMatrixWorld(); r.render(scene, cam);
    onDraw(knobs.map(q => { const p = q.clone().project(cam); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h]; }), !moving);
  };
  const invalidate = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  // compile without freezing the page, then draw
  r.compileAsync(scene, cam).catch(() => {}).then(() => { ready = true; invalidate(); });
  return {
    onDraw(fn) { onDraw = fn; invalidate(); },
    resize(nw, nh) { if (!nw || !nh) return; w = nw; h = nh; r.setSize(w, h, false); invalidate(); },
    setView(name) { view = name; yaw = pitch = 0; moving = { from: performance.now(), look: look.clone(), pos: eye.clone() }; invalidate(); },
    orbit(dx, dy) { yaw = THREE.MathUtils.clamp(yaw - dx * .01, -1.5, 2.3); pitch = THREE.MathUtils.clamp(pitch - dy * .008, -1.1, 1.1); invalidate(); },
    light(index, color) { if (lit === index + color) return; lit = index + color; pegMeshes.forEach((m, i) => { m.material.emissive.set(i === index ? color : '#000000'); m.material.emissiveIntensity = i === index ? .65 : 0; }); invalidate(); },
    invalidate,
  };
}
