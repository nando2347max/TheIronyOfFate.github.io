import * as T from 'three';
import {
  reflector, texture as tsTexture, uv, vec2, vec3, float, normalize, cameraPosition, positionWorld,
  luminance, normalView, positionView, abs, pow, time, sin, mix,
} from 'three/tsl';
import { placeModel } from '../core/assets.js';
import { assetUrl } from '../core/paths.js';
import { t, onLanguage } from '../core/text.js';

const dt60 = (v, d) => 1 - Math.exp(-v * d), clamp = T.MathUtils.clamp;
// Glb node names reach three sanitized (spaces → _ , ':' removed); the original is in userData.name.
const nodeBy = (root, name) => { let f = null; root.traverse(o => { if (!f && (o.userData?.name === name || o.name === name)) f = o; }); return f; };
const yawOf = (q) => new T.Euler().setFromQuaternion(q, 'YXZ').y;

// Clip names in models/sedan.glb (Stern Soviet Sedan v8, with the Winter Sentinel rig inside).
const CLIP = { entry: '01', idle: '02', left: '03', right: '04', drift: '05', impact: '06', move: '07', exit: '08' };
const ENTRY_HANDOFF = 4.3; // the clip's own drive-away starts at 4.43 s: the player drives from here

export function createGame({ scene, camera, renderer, lighting, ui, input, flow, tuning, state, audio }) {
  // Phones: lighter reflection, no shadow map, fewer motes; the touch stick and buttons drive it all.
  const phone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
  // ───────────────────────── light & look: cold moonlit night, warm practicals ─────────────────────────
  lighting.setTime('night');
  lighting.setEnvironment({ sky: false, sun: false, fog: false, background: new T.Color('#010307'), exposure: 1.1 });
  lighting.setGrade?.('film');
  lighting.setLens?.({ vignette: true, bloom: 1, grain: !phone });
  scene.fog = new T.FogExp2('#02060c', 0.006);
  scene.add(new T.HemisphereLight('#7f93b8', '#120e0c', 0.3));
  const moon = new T.DirectionalLight('#9ebcf2', 0.6); moon.position.set(-28, 30, -12); scene.add(moon);
  camera.fov = 52; camera.updateProjectionMatrix();

  const mk = (g, mat, x, y, z, parent = scene) => { const m = new T.Mesh(g, mat); m.position.set(x, y, z); parent.add(m); return m; };

  // ───────────────────────── the ice: user texture + planar reflection ─────────────────────────
  const iceMap = new T.TextureLoader().load(assetUrl('textures/ice.jpg'));
  iceMap.colorSpace = T.SRGBColorSpace; iceMap.wrapS = iceMap.wrapT = T.RepeatWrapping; iceMap.anisotropy = 8;
  const iceUV = positionWorld.xz.div(15);
  const iceSample = tsTexture(iceMap, iceUV);
  const floor = new T.MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0 });
  // Bright enough to catch the headlights (so Ippolit's shadow shows as a gap in the beam); dark under the moon.
  const frost = luminance(iceSample.rgb).mul(2.4).clamp(0, 1); // white cracks/frost scatter: less mirror
  floor.colorNode = iceSample.rgb.mul(vec3(0.5, 0.54, 0.6)).mul(frost.mul(0.7).add(0.3)).add(vec3(0.006, 0.008, 0.012));
  floor.roughnessNode = mix(float(0.72), float(0.92), frost); // the mirror comes from the reflection layer; a matte base keeps headlights from turning into a blinding highlight
  const reflection = reflector({ resolutionScale: phone ? 0.45 : 0.8, bounces: false });
  // A little of the crack pattern bends the reflection, like real black ice.
  reflection.uvNode = reflection.uvNode.add(iceSample.rg.sub(0.15).mul(0.0035));
  const eye = normalize(cameraPosition.sub(positionWorld));
  const fresnel = float(1).sub(eye.y.clamp(0, 1)).pow(2.5).mul(0.75).add(0.35); // black ice: a real mirror
  floor.emissiveNode = reflection.rgb.mul(fresnel).mul(float(1).sub(frost.mul(0.45))).mul(1.15);
  const ground = mk(new T.PlaneGeometry(2400, 2400), floor, 0, -0.035, 0); // follows the camera: the ice never ends
  ground.rotation.x = -Math.PI / 2; ground.add(reflection.target);
  ground.receiveShadow = true; // Ippolit, the car and the bollards throw real shadows in the headlights

  // ───────────────────────── course ─────────────────────────
  const ledMat = new T.MeshBasicMaterial({ color: new T.Color(0.45, 2.2, 2.0) });
  const GATE_Z = 520, GATE_W = 7;
  for (const x of [-GATE_W, GATE_W]) { mk(new T.BoxGeometry(0.3, 3.4, 0.34), ledMat, x, 1.7, GATE_Z); mk(new T.BoxGeometry(0.12, 0.016, 14), ledMat, x, 0.015, GATE_Z); }
  mk(new T.BoxGeometry(GATE_W * 2 + 0.3, 0.22, 0.3), ledMat, 0, 3.45, GATE_Z);
  for (let zz = 22; zz < GATE_Z - 6; zz += 12) mk(new T.BoxGeometry(0.1, 0.011, 1.4), ledMat, 0, 0.012, zz);
  const gateLight = new T.PointLight('#6ff3e4', 40, 30, 2); gateLight.position.set(0, 3, GATE_Z); scene.add(gateLight);
  const stones = new T.MeshStandardMaterial({ color: '#394653', roughness: 0.86 });
  const warn = new T.MeshBasicMaterial({ color: new T.Color(1.6, 0.6, 0.25) });
  const props = [];
  let rs = 7; const rnd = () => ((rs = (Math.imul(rs, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 46; i++) { const zz = 40 + rnd() * (GATE_Z - 60), xx = (rnd() - 0.5) * 70; if (Math.abs(xx) < 2.5) continue;
    const o = mk(new T.CylinderGeometry(0.45, 0.56, 0.68, 7), stones, xx, 0.32, zz); o.castShadow = true; mk(new T.CylinderGeometry(0.36, 0.36, 0.04, 7), warn, xx, 0.68, zz); props.push(o); }
  // ───────────────────────── blue glow: drifting frost motes ─────────────────────────
  const MOTES = phone ? 120 : 260;
  const motes = new T.InstancedMesh(new T.IcosahedronGeometry(0.022, 0), new T.MeshBasicMaterial({ color: new T.Color(0.35, 1.0, 2.2), transparent: true, opacity: 0.6, depthWrite: false, blending: T.AdditiveBlending }), MOTES);
  motes.frustumCulled = false; scene.add(motes);
  const moteSeed = Array.from({ length: MOTES }, (_, i) => ({ x: Math.random() * 44 - 22, y: Math.random() * 3.2 + 0.08, z: Math.random() * 44 - 22, p: Math.random() * 6.28, s: 0.6 + Math.random() * 1.4 }));
  const mm = new T.Matrix4(), mq = new T.Quaternion(), ms = new T.Vector3(), mp = new T.Vector3();
  // A night sky that glows a little at the horizon, behind the city.
  const skyMat = new T.MeshBasicNodeMaterial({ side: T.BackSide, depthWrite: false, fog: false });
  const hy = normalize(positionWorld.sub(cameraPosition)).y;
  skyMat.colorNode = mix(vec3(0.012, 0.02, 0.038), vec3(0.002, 0.004, 0.009), hy.clamp(0, 1).pow(0.5)).add(vec3(0.03, 0.018, 0.01).mul(float(1).sub(abs(hy).mul(14)).clamp(0, 1).pow(2)));
  const sky = new T.Mesh(new T.SphereGeometry(1200, 32, 16), skyMat); sky.renderOrder = -1; scene.add(sky);

  // ───────────────────────── the frozen city, very far across the river ─────────────────────────
  // A long strip of lit buildings on its embankment, all the way round at the far edge of the ice.
  // The ring follows the camera, so the city always stays the same distance away.
  const ring = new T.Group(); scene.add(ring);
  const RING_R = 760, RING_N = 9;
  for (let i = 0; i < RING_N; i++) {
    const ang = (i / RING_N) * Math.PI * 2, slot = new T.Group();
    slot.position.set(Math.sin(ang) * RING_R, -0.6, Math.cos(ang) * RING_R); slot.rotation.y = ang + Math.PI; ring.add(slot);
    const city = placeModel('models/skyline.glb', slot);
    city.ready.then(({ model }) => model.traverse(o => { if (!o.isMesh) return; const m = o.material = o.material.clone();
      m.fog = false; m.metalness = 0; m.roughness = 0.9; m.color = new T.Color(0.18, 0.2, 0.26);
      if (m.map) { m.emissiveMap = m.map; m.emissive = new T.Color(1.0, 0.72, 0.42); m.emissiveIntensity = 1.6; } o.castShadow = o.receiveShadow = false; o.frustumCulled = false; }));
  }

  // ───────────────────────── ice spray from the rear wheels ─────────────────────────
  const SPRAY = phone ? 90 : 180;
  const spray = new T.InstancedMesh(new T.IcosahedronGeometry(0.035, 0), new T.MeshBasicMaterial({ color: new T.Color(1.1, 1.5, 2.0), transparent: true, opacity: 0.85, depthWrite: false, blending: T.AdditiveBlending }), SPRAY);
  spray.frustumCulled = false; scene.add(spray);
  const sp = Array.from({ length: SPRAY }, () => ({ life: 0, x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0 })); let spIdx = 0, spAcc = 0;
  function emitSprayAt(px, pz, rate, dt, mvx, mvz) {
    spAcc += rate * dt;
    while (spAcc >= 1) { spAcc -= 1; const q = sp[spIdx = (spIdx + 1) % SPRAY]; q.x = px + (Math.random() - 0.5) * 0.6; q.z = pz + (Math.random() - 0.5) * 0.6; q.y = 0.05; q.life = 0.4 + Math.random() * 0.5;
      q.vx = mvx * 0.5 + (Math.random() - 0.5) * 3; q.vz = mvz * 0.5 + (Math.random() - 0.5) * 3; q.vy = 0.8 + Math.random() * 1.8; }
  }
  function emitSpray(rate, dt, sideSign) {
    spAcc += rate * dt;
    while (spAcc >= 1) { spAcc -= 1; const q = sp[spIdx = (spIdx + 1) % SPRAY]; const wsx = (Math.random() < 0.5 ? -0.75 : 0.75), c = Math.cos(a), sn = Math.sin(a);
      q.x = x + wsx * c - 1.35 * sn; q.z = z - wsx * sn - 1.35 * c; q.y = 0.05; q.life = 0.5 + Math.random() * 0.5;
      const out = (2 + Math.random() * 3) * sideSign; q.vx = out * c - (1 + Math.random() * 2) * sn + (Math.random() - 0.5); q.vz = -out * sn - (1 + Math.random() * 2) * c + (Math.random() - 0.5); q.vy = 1 + Math.random() * 2.2; }
  }

  // ───────────────────────── the car (model + animations) ─────────────────────────
  const car = placeModel('models/sedan.glb', scene);
  // Lights live beside the model (placeModel swaps the holder's children when the file changes).
  const carFx = new T.Group(); scene.add(carFx);
  // Soft halos around each lamp (light seen glowing around the lens, not a blinding bloom).
  const haloTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t; })();
  const halos = []; // { sprite, front: bool, base }
  function addHalo(pos, color, size, front) {
    const m = new T.SpriteMaterial({ map: haloTex, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    const sp = new T.Sprite(m); sp.position.copy(pos); sp.scale.setScalar(size); sp.renderOrder = 5; carFx.add(sp); halos.push({ sprite: sp, front, base: size });
  }
  const glassRT = new T.CubeRenderTarget(phone ? 64 : 128); glassRT.texture.type = T.HalfFloatType;
  const glassCam = new T.CubeCamera(0.3, 300, glassRT); carFx.add(glassCam); let glassTick = 0;
  const HEAD_I = 640; const heads = [];
  for (const sx of [-0.62, 0.62]) {
    const spot = new T.SpotLight('#ffe2b8', HEAD_I, 80, 0.46, 0.85, 2); // penumbra 1 = fully feathered edge
    spot.position.set(sx, 0.68, 2.08); spot.target.position.set(sx * 1.6, -0.2, 16); // at the lamp, in front of the wheels
    spot.castShadow = !phone || sx < 0; spot.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048); spot.shadow.bias = -0.0002; spot.shadow.normalBias = 0.02; spot.shadow.radius = 4; spot.shadow.camera.near = 0.2; spot.shadow.camera.far = 80;
    carFx.add(spot, spot.target);
    heads.push(spot); spot.intensity = 100;
  }
  // The dashboard's own warm glow on Ippolit's face.
  const dash = new T.PointLight('#ffb070', 0.3, 1.6, 2); dash.position.set(0.35, 1.0, 0.55); carFx.add(dash);
  // Rear lamps: red light from each tail lamp, shining back and down onto the ice.
  const tails = [];
  for (const sx of [-0.62, 0.62]) {
    const tl = new T.SpotLight('#ff1e10', 22, 9, 0.9, 1, 2); tl.position.set(sx, 0.66, -2.16); tl.target.position.set(sx * 1.3, -0.3, -9);
    carFx.add(tl, tl.target); tails.push(tl);
  }

  const WALK_SPEED = 1.8, RUN_SPEED = 3.2, TURN_RATE = 7; let aboutFace = 0, wasBack = false, turnDir = 1; let walkSpeed = 0, walkTurn = 0;
  let steerWheel, standAction, walkW = 0, headBone, carModel, sedanRoot, senRoot, senBind, wheels = [], doorLocal = new T.Vector3(), carMixer, walkMixer, walkAction;
  const A = {}; const tailMats = [], headMats = [];
  const walker = new T.Group(); scene.add(walker);
  const himLight = new T.PointLight('#b9cdf0', 2.2, 4.5, 2); himLight.position.set(0.7, 2.4, -1.4); walker.add(himLight); /* soft fill so he is always readable */
  const walkerTilt = new T.Group(); walker.add(walkerTilt); const walkerInner = new T.Group(); walkerTilt.add(walkerInner);

  car.ready.then(({ model, animations }) => {
    carModel = model;
    sedanRoot = nodeBy(model, 'Sedan Motion Root'); senRoot = nodeBy(model, 'Winter Sentinel motion root');
    if (!sedanRoot || !senRoot) return;
    // Size and ground the car by its own body: the character standing outside would widen the box.
    const hp = car.holder.position.clone(), hr = car.holder.rotation.y;
    car.holder.position.set(0, 0, 0); car.holder.rotation.y = 0;
    model.rotation.y = Math.PI / 2; model.scale.setScalar(1); model.position.set(0, 0, 0); car.holder.updateMatrixWorld(true);
    let box = new T.Box3().setFromObject(sedanRoot); const s = 4.2 / box.getSize(new T.Vector3()).z;
    model.scale.setScalar(s); car.holder.updateMatrixWorld(true); box = new T.Box3().setFromObject(sedanRoot);
    const c = box.getCenter(new T.Vector3()); model.position.set(-c.x, -box.min.y, -c.z);
    car.holder.position.copy(hp); car.holder.rotation.y = hr; model.updateMatrix();
    sedanRoot.traverse(o => { if (o.isMesh) o.castShadow = false; });
    // Windows: a faint live reflection of the world around the car (you can see Ippolit in the glass).
    glassCam.position.set(0, 1.2, 0);
    model.traverse(o => { if (!o.isMesh) return; for (const m of [o.material].flat()) if (/glass/i.test(m.name)) { m.envMap = glassRT.texture; m.envMapIntensity = 0.55; m.roughness = 0.04; m.metalness = 0; m.needsUpdate = true; } });
    // Lamp halos at the real lens positions (in the car's frame).
    car.holder.updateMatrixWorld(true); const inv = new T.Matrix4().copy(car.holder.matrixWorld).invert(), bb = new T.Box3(), cc = new T.Vector3();
    model.traverse(o => { if (!o.isMesh) return; const n = o.material?.name || '';
      const head = /^Headlamp.*optical lens/.test(n), tailL = /^Rear tail.*optical lens/.test(n); if (!head && !tailL) return;
      bb.setFromObject(o).getCenter(cc).applyMatrix4(inv);
      if (head) addHalo(cc.clone().add(new T.Vector3(0, 0, 0.06)), new T.Color(1.0, 0.85, 0.62).multiplyScalar(0.9), 0.75, true);
      else addHalo(cc.clone().add(new T.Vector3(0, 0, -0.06)), new T.Color(1.0, 0.08, 0.03).multiplyScalar(1.1), 0.7, false); });
    const seenMats = new Set();
    model.traverse(o => { if (!o.isMesh) return; for (const m of [o.material].flat()) { if (seenMats.has(m)) continue; seenMats.add(m); if (m.metalness > 0.3) m.metalness = 0.3; if (m.roughness < 0.3) m.roughness = 0.3; if (!m.transparent && o.parent && sedanRoot && m.color && !/glass|window|lamp|tail/i.test(o.userData?.name || o.name)) m.color.multiplyScalar(1.35); } });
    headBone = nodeBy(model, 'mixamorig:Head'); headFront = nodeBy(model, 'headfront');
    senRoot.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    senBind = { p: senRoot.position.clone(), q: senRoot.quaternion.clone(), s: senRoot.scale.clone() };
    doorLocal.copy(senBind.p).applyMatrix4(model.matrix);
    walkerInner.rotation.y = model.rotation.y; walkerInner.scale.copy(model.scale); walkerInner.position.y = model.position.y - HIP_H; walkerTilt.position.y = HIP_H;
    steerWheel = nodeBy(model, 'Steering wheel rotation');
    wheels = ['Left Front Wheel', 'Right Front Wheel', 'Left Rear Wheel', 'Right Rear Wheel'].map(n => nodeBy(model, n)).filter(Boolean);
    // Lamps: make the lenses glow (own copies of the shared materials).
    model.traverse(o => {
      if (!o.isMesh) return;
      const mn = o.material?.name || '';
      if (/^Headlamp.*optical lens/.test(mn)) { o.material = o.material.clone(); o.material.emissive = new T.Color('#ffe6c4'); o.material.emissiveIntensity = 1.3; headMats.push(o.material); }
      if (/^Rear tail.*optical lens/.test(mn)) { o.material = o.material.clone(); o.material.emissive = new T.Color('#ff1808'); o.material.emissiveIntensity = 3.5; o.material.toneMapped = true; tailMats.push(o.material); }
    });
    carMixer = new T.AnimationMixer(model);
    for (const clip of animations) { const k = Object.entries(CLIP).find(([, p]) => clip.name.startsWith(p))?.[0]; if (k) A[k] = carMixer.clipAction(clip); }
    for (const k of ['entry', 'drift', 'impact', 'exit']) if (A[k]) { A[k].setLoop(T.LoopOnce, 1); A[k].clampWhenFinished = true; }
    startDriveActions();
    if (mode === 'walk') toWalker(wx, wz, wheading);
  });
  // Walk cycle (same Mixamo rig as the Winter Sentinel) for when he is on foot.
  const walkFile = placeModel('models/walk.glb', new T.Group());
  Promise.all([car.ready, walkFile.ready]).then(([, { animations }]) => {
    if (!senRoot || !animations?.length) return;
    walkMixer = new T.AnimationMixer(senRoot); walkAction = walkMixer.clipAction(animations[0]);
    const exitClip = A.exit?.getClip(), entryClip = A.entry?.getClip();
    if (exitClip) {
      // A breathing, weight-shifting idle on his own standing pose (the exit clip's last frame).
      const LEN = 8, FPS = 30, N = LEN * FPS + 1, times = Float32Array.from({ length: N }, (_, i) => i / FPS);
      const W = (f) => Math.sin((f / LEN) * Math.PI * 2);
      // Relaxed idle: breathing, a slow weight shift from leg to leg, a look around, arms hanging loose.
      const MOVES = {
        mixamorigSpine: [[1, 0, 0], (t) => 0.025 * W(t * 4)], mixamorigSpine1: [[1, 0, 0], (t) => 0.03 * W(t * 4 + 0.3)],
        mixamorigSpine2: [[1, 0, 0], (t) => 0.035 * W(t * 4 + 0.6)], mixamorigNeck: [[0, 1, 0], (t) => 0.12 * W(t + 0.15)],
        mixamorigHead: [[0, 1, 0], (t) => 0.32 * W(t) * Math.abs(W(t * 0.5 + 0.1))], mixamorigHips: [[0, 0, 1], (t) => 0.045 * W(t * 2)],
        mixamorigLeftUpLeg: [[0, 0, 1], (t) => -0.04 * W(t * 2)], mixamorigRightUpLeg: [[0, 0, 1], (t) => -0.04 * W(t * 2)],
        mixamorigLeftArm: [[0, 0, 1], (t) => 0.05 * W(t * 4 + 0.5)], mixamorigRightArm: [[0, 0, 1], (t) => -0.05 * W(t * 4 + 0.8)],
        mixamorigLeftForeArm: [[1, 0, 0], (t) => 0.06 * W(t * 2 + 0.2)], mixamorigRightForeArm: [[1, 0, 0], (t) => 0.06 * W(t * 2 + 0.7)],
      };
      const qb = new T.Quaternion(), qd = new T.Quaternion(), ax = new T.Vector3();
      const tracks = exitClip.tracks.filter(tr => tr.name.startsWith('mixamorig')).map(tr => {
        const n = tr.getValueSize(), src = null, last = src ? src.values.slice(0, n) : tr.values.slice(tr.values.length - n), [bone, prop] = tr.name.split('.');
        const mv = prop === 'quaternion' && MOVES[bone];
        if (!mv) return new tr.constructor(tr.name, [0], last);
        const vals = new Float32Array(N * 4); qb.fromArray(last); ax.fromArray(mv[0]);
        for (let i = 0; i < N; i++) { qd.setFromAxisAngle(ax, mv[1](times[i])); qd.premultiply(qb); qd.toArray(vals, i * 4); }
        return new T.QuaternionKeyframeTrack(tr.name, times, vals);
      });
      standAction = walkMixer.clipAction(new T.AnimationClip('Idle', LEN, tracks));
    }
    if (mode === 'walk') { walkAction.play(); standAction?.play(); }
  });

  // ── working mirrors in first person: the rear-view mirror and a faint reflection in the driver's window ──
  const mirrors = []; // { mesh, normalMat, fpMat }
  function planeOf(mesh) {
    mesh.updateWorldMatrix(true, false);
    const g = mesh.geometry; g.computeBoundingBox(); const bb = g.boundingBox, sz = bb.getSize(new T.Vector3());
    const c = bb.getCenter(new T.Vector3()).applyMatrix4(mesh.matrixWorld);
    // the glass is a thin slab: its thinnest local axis is the surface normal
    const ax = sz.x <= sz.y && sz.x <= sz.z ? new T.Vector3(1, 0, 0) : sz.y <= sz.z ? new T.Vector3(0, 1, 0) : new T.Vector3(0, 0, 1);
    const n = ax.transformDirection(mesh.matrixWorld);
    return { c, n };
  }
  function setupMirrors(model) {
    const hp = car.holder.position.clone(), hr = car.holder.rotation.y; car.holder.position.set(0, 0, 0); car.holder.rotation.y = 0; car.holder.updateMatrixWorld(true);
    model.updateMatrixWorld(true); const head = headFront.getWorldPosition(new T.Vector3()); // seated at the wheel (set up on first use)
    eyeLocal = head.clone(); // the holder sits at the origin here, so this is already in the car's frame
    model.traverse(o => {
      if (!o.isMesh) return; const mname = o.material?.name || '', nname = o.userData?.name ?? o.name;
      const isMirror = /Rearview mirror surface/.test(mname), isWindow = /Driver door glass/.test(nname);
      if (!isMirror && !isWindow) return;
      const { c, n } = planeOf(o); if (n.dot(head.clone().sub(c)) < 0) n.negate(); // face the driver
      if (isMirror) { const back = new T.Vector3(0, 0, -1); n.copy(head.clone().sub(c).normalize().add(back).normalize()); } // aimed like a real mirror: eyes -> straight back
      const target = new T.Object3D(); target.position.copy(c); target.lookAt(c.clone().add(n)); o.attach(target);
      const refl = reflector({ resolutionScale: isMirror ? 0.35 : 0.5, bounces: false }); refl.target.matrixAutoUpdate = true;
      target.add(refl.target);
      const m = new T.MeshStandardNodeMaterial({ roughness: 0.05, metalness: 0 });
      if (isMirror) { m.colorNode = vec3(0, 0, 0); m.emissiveNode = refl.rgb.mul(1.8).add(vec3(0.012, 0.014, 0.018)); }
      else { m.transparent = true; m.opacity = o.material.opacity ?? 0.3; m.color.copy(o.material.color ?? new T.Color('#9fb0b8')); m.depthWrite = false; m.emissiveNode = refl.rgb.mul(0.32); }
      mirrors.push({ mesh: o, normalMat: o.material, fpMat: m, refl });
    });
    // Door mirrors are baked into the body: find each mirror head (furthest-out points at mirror height,
    // front half of the car) and fit a reflective glass onto its rear face, angled toward the driver.
    const pts = { 1: [], '-1': [] }, v = new T.Vector3();
    sedanRoot.traverse(o => { if (!o.isMesh || /glass/i.test(o.material?.name || '')) return; const pa = o.geometry.attributes.position; if (!pa) return; o.updateWorldMatrix(true, false);
      for (let i = 0; i < pa.count; i += 1) { v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); if (v.y > 0.9 && v.y < 1.2 && v.z > 0.2 && v.z < 1.2) pts[Math.sign(v.x) || 1].push(v.clone()); } });
    for (const side of [1, -1]) {
      const arr = pts[side]; if (arr.length < 20) continue;
      const maxX = Math.max(...arr.map(p => Math.abs(p.x))), tip = arr.find(p => Math.abs(p.x) === maxX);
      const cl = arr.filter(p => Math.abs(p.x) > maxX - 0.07 && Math.abs(p.y - tip.y) < 0.12 && Math.abs(p.z - tip.z) < 0.18); if (cl.length < 6) continue; // just the mirror head
      const bb = new T.Box3().setFromPoints(cl), c = bb.getCenter(new T.Vector3()), sz = bb.getSize(new T.Vector3());
      const w = Math.max(0.1, Math.min(0.2, sz.x * 1.6)), h = Math.max(0.07, Math.min(0.13, sz.y * 0.8));
      const glass = new T.Mesh(new T.CircleGeometry(0.5, 24), null); glass.scale.set(w, h, 1);
      glass.position.set(c.x - side * 0.035, c.y, bb.min.z - 0.012); glass.renderOrder = 2;
      const toEye = head.clone().sub(glass.position).normalize(), n = toEye.add(new T.Vector3(0, 0, -1)).normalize();
      glass.lookAt(glass.position.clone().add(n)); model.attach(glass);
      const refl = reflector({ resolutionScale: phone ? 0.2 : 0.3, bounces: false }); const tgt = new T.Object3D(); glass.add(tgt); tgt.add(refl.target);
      const m = new T.MeshStandardNodeMaterial({ roughness: 0.05, metalness: 0 }); m.colorNode = vec3(0, 0, 0); m.emissiveNode = refl.rgb.mul(1.8).add(vec3(0.012, 0.014, 0.018));
      const plain = new T.MeshStandardMaterial({ color: '#2a3036', roughness: 0.15, metalness: 0.6 }); glass.material = plain;
      mirrors.push({ mesh: glass, normalMat: plain, fpMat: m, refl, always: true });
    }
    car.holder.position.copy(hp); car.holder.rotation.y = hr; car.holder.updateMatrixWorld(true);
  }
  let mirrorsOn = false, eyeLocal = null;
  let mirrorsReady = false;
  function setMirrors(on, seated) { if (seated && !mirrorsReady && carModel && headFront) { mirrorsReady = true; setupMirrors(carModel); mirrorsOn = null; } if (on === mirrorsOn) return; mirrorsOn = on; for (const m of mirrors) m.mesh.material = on || m.always ? m.fpMat : m.normalMat; }

  // ── hands on the wheel: two-bone IK to grip points on the rim (they turn with the wheel) + curled fingers ──
  let rimInfo = null, ikW = 0;
  const _a = new T.Vector3(), _b = new T.Vector3(), _c = new T.Vector3(), _q = new T.Quaternion(), _q2 = new T.Quaternion(), _ax = new T.Vector3();
  function setupGrip() {
    if (!steerWheel) return; let rim = null; carModel.traverse(o => { if (o.isMesh && /steering-wheel rim/i.test(o.material?.name || '')) rim = o; });
    if (!rim) return; car.holder.updateMatrixWorld(true);
    const inv = new T.Matrix4().copy(steerWheel.matrixWorld).invert(), bb = new T.Box3();
    rim.geometry.computeBoundingBox(); const corners = [];
    for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) corners.push(new T.Vector3(x ? rim.geometry.boundingBox.max.x : rim.geometry.boundingBox.min.x, y ? rim.geometry.boundingBox.max.y : rim.geometry.boundingBox.min.y, z ? rim.geometry.boundingBox.max.z : rim.geometry.boundingBox.min.z).applyMatrix4(rim.matrixWorld).applyMatrix4(inv));
    bb.setFromPoints(corners); const c = bb.getCenter(new T.Vector3()), sz = bb.getSize(new T.Vector3());
    // rim plane = the two largest local extents; 'up' = whichever of them points most upward in the world
    const axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)], ext = [sz.x, sz.y, sz.z];
    const order = [0, 1, 2].sort((i, j) => ext[j] - ext[i]); const p1 = axes[order[0]], p2 = axes[order[1]];
    const wq = steerWheel.getWorldQuaternion(new T.Quaternion()), up1 = Math.abs(p1.clone().applyQuaternion(wq).y), up2 = Math.abs(p2.clone().applyQuaternion(wq).y);
    // find the top of the rim in the world, then grip at ten-to-two either side of it
    const R0 = Math.max(ext[order[0]], ext[order[1]]) / 2 * 0.93, ring = (th) => c.clone().addScaledVector(p1, R0 * Math.cos(th)).addScaledVector(p2, R0 * Math.sin(th));
    let best = 0, bestY = -1e9; for (let i = 0; i < 72; i++) { const th = i / 72 * Math.PI * 2, y = ring(th).applyMatrix4(steerWheel.matrixWorld).y; if (y > bestY) { bestY = y; best = th; } }
    rimInfo = { pts: [best - 0.95, best + 0.95].map(ring) };
    const w0 = rimInfo.pts[0].clone().applyMatrix4(steerWheel.matrixWorld), lh = bone('LeftHand')?.getWorldPosition(new T.Vector3());
    const w1 = rimInfo.pts[1].clone().applyMatrix4(steerWheel.matrixWorld);
    rimInfo.left = lh && lh.distanceTo(w1) < lh.distanceTo(w0) ? 1 : 0; // each hand keeps its own side of the wheel
  }
  const wpos = (o, v) => o.getWorldPosition(v);
  function rotWorld(bone, q) { bone.getWorldQuaternion(_q2); _q2.premultiply(q); const pq = bone.parent.getWorldQuaternion(new T.Quaternion()).invert(); bone.quaternion.copy(pq.multiply(_q2)); bone.updateMatrixWorld(true); }
  const lastAxis = {};
  function solveArm(upper, lower, hand, t, w) {
    const o1 = upper.quaternion.clone(), o2 = lower.quaternion.clone();
    wpos(upper, _a); wpos(lower, _b); wpos(hand, _c);
    const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c), d = Math.min(_a.distanceTo(t), l1 + l2 - 1e-3);
    const ba = _a.clone().sub(_b), bc = _c.clone().sub(_b), cur = ba.angleTo(bc), want = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
    _ax.crossVectors(ba, bc); const key = upper.name; if (_ax.lengthSq() > 1e-6) { _ax.normalize(); lastAxis[key] = _ax.clone(); } else if (lastAxis[key]) _ax.copy(lastAxis[key]); if (lastAxis[key]) rotWorld(lower, _q.setFromAxisAngle(_ax, want - cur));
    wpos(hand, _c); _q.setFromUnitVectors(_c.clone().sub(_a).normalize(), t.clone().sub(_a).normalize()); rotWorld(upper, _q);
    if (w < 1) { upper.quaternion.slerpQuaternions(o1, upper.quaternion.clone(), w); lower.quaternion.slerpQuaternions(o2, lower.quaternion.clone(), w); upper.updateMatrixWorld(true); }
  }
  const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
  function gripHands(w) {
    if (!rimInfo) setupGrip(); if (!rimInfo || w <= 0.001) return;
    car.holder.updateMatrixWorld(true);
    // hands slide along the rim: they follow only a little of the wheel's turn and stay on their own side
    const pts = rimInfo.pts.map(p => p.clone().applyAxisAngle(steerAxis, steerS * 1.9 * 0.82).applyMatrix4(steerWheel.matrixWorld));
    for (const s of ['Left', 'Right']) {
      const up = bone(s + 'Arm'), lo = bone(s + 'ForeArm'), ha = bone(s + 'Hand'); if (!up || !lo || !ha) continue;
      // start every frame from the same calm arm pose, so the steering clips' hand-over-hand motion can't fight the grip
      if (!armRest[s]) armRest[s] = [up.quaternion.clone(), lo.quaternion.clone(), ha.quaternion.clone()];
      up.quaternion.copy(armRest[s][0]); lo.quaternion.copy(armRest[s][1]); ha.quaternion.copy(armRest[s][2]); up.updateMatrixWorld(true);
      const t = pts[s === 'Left' ? rimInfo.left : 1 - rimInfo.left];
      solveArm(up, lo, ha, t, w);
      for (const f of FINGERS) for (let i = 1; i <= 3; i++) setBend(s + 'Hand' + f + i, (s === 'Left' ? 1 : -1) * GRIP_CURL * w * (i === 1 ? 0.9 : 1.1));
      setBend(s + 'HandThumb2', (s === 'Left' ? 1 : -1) * 0.5 * w);
    }
  }
  const GRIP_CURL = 1.15, fingerRest = {}, armRest = {};
  function setBend(n, ang) { const b = bone(n); if (!b) return; if (!fingerRest[n]) fingerRest[n] = b.quaternion.clone(); b.quaternion.copy(fingerRest[n]).multiply(pq.setFromAxisAngle(AX.z, ang)); }

  function startDriveActions() {
    if (!carMixer) return;
    carMixer.stopAllAction();
    for (const k of ['idle', 'move']) A[k]?.reset().setEffectiveWeight(1).play();
    for (const k of ['left', 'right']) if (A[k]) { A[k].reset().setEffectiveWeight(1).play(); A[k].paused = true; A[k].setEffectiveWeight(0); }
  }

  // Root motion stays out: the game drives the car. Keep the body's roll/pitch/bounce from the clip
  // and the character's pose relative to the car.
  const Ms = new T.Matrix4(), Mn = new T.Matrix4(), Mr = new T.Matrix4(), qt = new T.Quaternion(), qs = new T.Quaternion(), v3 = new T.Vector3(), ONE = new T.Vector3(1, 1, 1);
  function stripRootMotion() {
    Ms.compose(sedanRoot.position, sedanRoot.quaternion, sedanRoot.scale);
    const q = sedanRoot.quaternion; qt.set(0, q.y, 0, q.w).normalize(); qs.copy(q).multiply(qt.invert());
    v3.set(0, sedanRoot.position.y, 0); Mr.compose(v3, qs, ONE);
    if (senRoot.parent === carModel) {
      Mn.compose(senRoot.position, senRoot.quaternion, senRoot.scale).premultiply(Ms.invert()).premultiply(Mr);
      Mn.decompose(senRoot.position, senRoot.quaternion, senRoot.scale);
    }
    sedanRoot.position.copy(v3); sedanRoot.quaternion.copy(qs);
  }

  // Extra bends on top of the animation: used for the fall, the slide and getting up.
  const PB = {}, pq = new T.Quaternion(), AX = { x: new T.Vector3(1, 0, 0), y: new T.Vector3(0, 1, 0), z: new T.Vector3(0, 0, 1) };
  function bone(n) { if (!(n in PB)) PB[n] = senRoot ? nodeBy(senRoot, 'mixamorig:' + n) : null; return PB[n]; }
  function bend(n, axis, ang) { const b = bone(n); if (b && ang) b.quaternion.multiply(pq.setFromAxisAngle(AX[axis], ang)); }
  function applyPose(p) {
    bend('Spine', 'x', p.spine * 0.4); bend('Spine1', 'x', p.spine * 0.3); bend('Spine2', 'x', p.spine * 0.3); bend('Neck', 'x', p.neck || 0);
    for (const [s, sg] of [['Left', 1], ['Right', -1]]) {
      bend(s + 'UpLeg', 'x', p.hip); bend(s + 'Leg', 'x', p.knee); bend(s + 'Foot', 'x', p.ankle || 0);
      bend(s + 'Arm', 'z', sg * p.armOut); bend(s + 'Arm', 'x', p.armFwd || 0); bend(s + 'ForeArm', 'z', sg * (p.elbow || 0));
    }
  }
  function toWalker(px, pz, heading) {
    if (!senRoot) return;
    carMixer?.stopAllAction(); // stopping restores the clips' bound values: do it before placing him
    walkerInner.add(senRoot);
    senRoot.position.set(0, senBind.p.y, 0); senRoot.quaternion.copy(senBind.q); senRoot.scale.copy(senBind.s);
    wx = px; wz = pz; wheading = heading; walker.position.set(wx, 0.007, wz); walker.rotation.y = wheading;
    walkAction?.reset().setEffectiveWeight(1).play(); standAction?.reset().setEffectiveWeight(1).play(); walkW = 0; 
  }
  // ── fall & get-up: key poses (body angle back from upright, hips height, joint bends) ──
  const HIP_H = 0.74, LEG_UP = 0.33, LEG_LO = 0.34, ANKLE_H = 0.07;
  const KP = {
    stand:  { th: 0,     hy: HIP_H, hip: 0,     knee: 0,   spine: 0,    armOut: 0,    elbow: 0,   neck: 0 },
    flail:  { th: 0.7,   hy: 0.6,   hip: -0.55, knee: 0.7, spine: -0.25, armOut: 1.5, elbow: 0.5, neck: 0.45 },
    lie:    { th: 1.5,   hy: 0.13,  hip: 0.06,  knee: 0.18, spine: 0.05, armOut: 1.2,  elbow: 0.45, neck: 0.4 },
    sit:    { th: 0.5,   hy: 0.15,  hip: -1.08, knee: 0.45, spine: 0.35, armOut: 0.35, elbow: 0.2, neck: 0.15 },
    crouch: { th: -0.3,  hy: 0.44,  hip: -1.45, knee: 2.15, spine: 0.45, armOut: 0.3,  elbow: 0.3, neck: -0.1 },
  };
  const mixK = (a, b, k) => { const o = {}; for (const n in a) o[n] = a[n] + (b[n] - a[n]) * k; return o; };
  const seq = (t, keys) => { for (let i = 0; i < keys.length - 1; i++) { const [t0, p0] = keys[i], [t1, p1] = keys[i + 1]; if (t <= t1) return mixK(KP[p0], KP[p1], T.MathUtils.smoothstep(t, t0, t1)); } return { ...KP[keys[keys.length - 1][1]] }; };
  const GETUP = 1.75;
  let body = KP.stand;
  function bailPose() {
    if (globalThis.__bodyKey) return (body = { ...KP[globalThis.__bodyKey] });
    if (getUpT >= 0) body = seq(getUpT, [[0, 'lie'], [0.55, 'sit'], [1.05, 'crouch'], [GETUP, 'stand']]);
    else if (bailT < 0.5) body = seq(bailT, [[0, 'stand'], [0.2, 'flail'], [0.5, 'lie']]);
    else { body = { ...KP.lie }; body.armOut += Math.sin(bailT * 7) * 0.12; body.knee += Math.sin(bailT * 5) * 0.1; }
    return body;
  }
  function applyBody() {
    const b = mode === 'bail' ? body : KP.stand;
    // Hips sit exactly as high as the legs reach, so the feet stay planted on the ice (no floating, no kicking).
    const thigh = b.th - b.hip, shin = b.knee - thigh;
    const legH = LEG_UP * Math.cos(thigh) + LEG_LO * Math.cos(shin) + ANKLE_H;
    const floor = Math.min(0.15, b.hy); // lying/sitting: hips rest on the ice
    walkerTilt.rotation.x = -b.th; walkerTilt.position.y = mode === 'bail' ? Math.max(floor, legH) : HIP_H;
  }
  function toCar() {
    if (!senRoot || !carModel) return;
    carModel.add(senRoot); senRoot.position.copy(senBind.p); senRoot.quaternion.copy(senBind.q); senRoot.scale.copy(senBind.s);
    walkAction?.stop(); standAction?.stop();
  }

  // ───────────────────────── music ─────────────────────────
  // Plays the moment the page opens wherever the browser allows sound; otherwise on the very first
  // touch, click or key press anywhere (browsers block sound until then: no page can skip that).
  const theme = new Audio(assetUrl('audio/ippolit.mp3')); theme.loop = true; theme.volume = 0.6; theme.preload = 'auto'; theme.autoplay = true;
  const GESTURES = ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown', 'click'];
  const startMusic = () => { if (!theme.paused) return; theme.play().then(() => GESTURES.forEach(g => removeEventListener(g, startMusic, true))).catch(() => {}); };
  GESTURES.forEach(g => addEventListener(g, startMusic, { capture: true, passive: true }));
  const toggleMusic = () => { theme.muted = !theme.muted; if (!theme.muted) startMusic(); };
  startMusic();

  // ───────────────────────── HUD ─────────────────────────
  const hud = document.createElement('div'); hud.className = 'ib';
  hud.innerHTML = `<style>.ib{color:#eef6fa;font:500 14px system-ui;text-shadow:0 2px 8px #001124}.ib header{position:absolute;top:max(18px,env(safe-area-inset-top));left:max(18px,env(safe-area-inset-left));padding:14px 18px;background:#06111ccc;border-left:3px solid #8decdf;border-radius:3px;backdrop-filter:blur(6px)}.ib small{font-size:10px;color:#88b4c4;letter-spacing:.23em}.ib h1{font-size:clamp(22px,4vw,36px);margin:1px 0 8px;letter-spacing:.17em;text-shadow:0 0 18px #59d8ff66}.ib p{margin:5px 0}.ib footer{position:absolute;bottom:max(25px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);background:#06131dd0;padding:10px 20px;text-align:center;border-radius:5px;white-space:nowrap;backdrop-filter:blur(6px)}.ib b{color:#ffd49e;display:block;letter-spacing:.15em}.ib button{font:700 13px system-ui;background:#9ce8dd;color:#091d29;border:0;border-radius:3px;padding:8px 14px;margin-top:8px}.ib .song{position:absolute;right:max(18px,env(safe-area-inset-right));bottom:max(22px,env(safe-area-inset-bottom));font-size:11px;letter-spacing:.18em;color:#9fd8ff;opacity:.75}html[data-input=touch] .ib footer{bottom:205px}.ib [hidden]{display:none}
.ib .title{position:absolute;inset:0}.ib .bar{position:absolute;left:0;right:0;height:11.5vh;background:#000;transition:height 1.2s cubic-bezier(.6,0,.2,1)}.ib .top{top:0}.ib .bot{bottom:0}
.ib .title.gone .bar{height:0}.ib .title.gone .tt,.ib .title.gone .cap{opacity:0;transform:translateY(12px);pointer-events:none}
.ib .fade{position:absolute;inset:0;background:#000;opacity:0;transition:opacity .45s}
.ib .tt{position:absolute;left:0;right:0;bottom:calc(11.5vh + 18px);padding:0 4vw;text-align:center;transition:opacity 1s,transform 1s}
.ib .tt small{font-size:clamp(9px,1.3vw,12px);letter-spacing:.45em;color:#9cc8dc;opacity:.8}
.ib .tt h2{margin:.25em 0 .1em;font:600 clamp(24px,5vw,64px)/1.05 'Georgia','Times New Roman',serif;letter-spacing:.14em;color:#f4f1ea;text-shadow:0 0 28px #5fd2ff55,0 0 2px #fff,0 6px 30px #000}
.ib .tt em{display:block;font:italic 400 clamp(13px,1.8vw,19px) Georgia,serif;letter-spacing:.3em;color:#ffcf96;margin-bottom:16px;text-shadow:0 0 14px #ff9a3c66}
.ib .tt .go{font:700 clamp(12px,1.4vw,14px) system-ui;letter-spacing:.32em;padding:13px 30px;background:transparent;color:#e9fbff;border:1px solid #8de9ff99;border-radius:2px;box-shadow:0 0 24px #4fd6ff33,inset 0 0 18px #4fd6ff22;animation:pulse 2.4s ease-in-out infinite}
.ib .tt .hint{font-size:10px;letter-spacing:.2em;color:#8aa9b8;margin-top:10px;opacity:.7}@media (max-width:600px){.ib header{padding:9px 12px}.ib h1{font-size:19px!important;margin-bottom:4px}.ib header .control{display:none}.ib header p{font-size:12px}.ib .tt small{letter-spacing:.25em}.ib .tt .hint{display:none}}
.ib .tap{position:absolute;top:calc(11.5vh + 12px);right:4vw;font:500 11px system-ui;letter-spacing:.25em;color:#ffcf96;opacity:.8;animation:pulse 2.4s infinite}.ib .tap.on{display:none}.ib .cap{position:absolute;top:calc(11.5vh + 14px);left:4vw;font:500 11px system-ui;letter-spacing:.35em;color:#cfe8f5aa;transition:opacity 1s}
@keyframes pulse{50%{box-shadow:0 0 40px #4fd6ff66,inset 0 0 26px #4fd6ff44;color:#fff}}
.ib.attract header,.ib.attract footer{display:none}</style><header><small></small><h1></h1><p class="goal"></p><p class="control"></p><button class="hit"></button></header><footer><b></b><span></span></footer><div class="song hit"></div><section class="title"><i class="bar top"></i><i class="bar bot"></i><div class="fade"></div><div class="tt"><small>A FROZEN RIVER · A SOVIET SEDAN · ONE MAN</small><h2>THE FATE OF IPPOLIT</h2><em>( game in progress )</em><button class="hit go"></button><p class="hint"></p></div><div class="cap"></div></section>`;
  ui.append(hud);
  const $ = s => hud.querySelector(s);

  // ───────────────────────── state ─────────────────────────
  const s0 = state?.drive ?? {};
  let x = s0.x ?? 0, z = s0.z ?? 4, a = s0.a ?? 0, vx = s0.vx ?? 0, vz = s0.vz ?? 0, wx = s0.wx ?? 0, wz = s0.wz ?? 0;
  let mode = s0.walking ? 'walk' : 'drive', wheading = s0.wheading ?? 0, spin = 0, clock = 0, exitNote = 0, skid = 0, total = 0, shake = 0;
  let steerS = 0, driftT = -1, impactT = -1, entryW = 0, cooldown = 0;
  const get = (id, d) => tuning.get(id) ?? d;
  const reset = () => {
    walkerTilt.rotation.x = 0; walkerTilt.position.y = HIP_H; getUpT = -1; yawRate = 0; x = 0; z = 4; a = 0; vx = vz = 0; wx = wz = 0; total = 0; spin = 0; driftT = impactT = -1; entryW = 0; shake = 0;
    if (mode !== 'drive') toCar(); mode = 'drive'; startDriveActions(); camYaw = 0; camPitch = 0.18; fpLook = 0; carOffset = 0; followYaw = 0;
  };
  const off = flow.on('restart', reset);
  input.bind({ run: ['ShiftLeft', 'ShiftRight', 'PadB'], exit: ['KeyE', 'PadX'], reset: ['KeyR', 'PadY'], music: ['KeyM'], view: ['KeyV', 'PadL'], recenter: ['KeyC', 'PadR'], start: ['Enter', 'NumpadEnter'] });
  function labels() {
    $('small').textContent = t('game.tag'); $('h1').textContent = t('game.title');
    $('.control').textContent = t(input.mode === 'touch' ? 'game.touch' : 'game.drive');
    $('.song').textContent = t('game.song'); $('.go').textContent = t(input.mode === 'touch' ? 'game.taptodrive' : 'game.presstodrive'); $('.hint').textContent = t(input.mode === 'touch' ? 'game.touch' : 'game.drive');
    touchFor(flow.state === 'ready');
  }
  let touchAttract;
  function touchFor(att) {
    if (touchAttract === att) return; touchAttract = att;
    input.touch(att ? { move: false, look: false, buttons: [] } : { move: true, look: true, buttons: [{ action: 'action', label: t('game.brakekey') }, { action: 'exit', label: t('game.exit') }, { action: 'view', label: t('game.view') }, { action: 'reset', label: t('game.reset') }] });
  }
  const lang = onLanguage(labels); labels();
  $('button').onclick = () => flow.restart();
  $('.go').onclick = () => { startMusic(); flow.restart(); };
  
  let attractT = /shot2/.test(location.search) ? 6.6 : /face/.test(location.search) ? 5.6 : 0, shot = -1;
  const ORBIT = { cx: -6, cz: 22, r: 8.5 };
  $('.song').onclick = () => toggleMusic();

  const FAST_EXIT = 6; let fastExit = false, exitVel = [0, 0], yawRate = 0, bvx = 0, bvz = 0, bspin = 0, bailT = 0, getUpT = -1, tiltK = 0, footOffset = 0, footYaw = 0, playT = 0, carOffset = 0, followYaw = 0, firstPerson = false, fpLook = 0, camPitch = 0.18, recenter = 0, wheadingTarget = null, headFront, headMesh, camYaw = 0, dragging = false, dragDX = 0, dragDY = 0, dragLast = null;
  const canvas = renderer.domElement;
  const onDown = (e) => { if (e.pointerType !== 'mouse' || flow.state === 'ready') return; dragging = true; dragLast = [e.clientX, e.clientY]; };
  const onMove = (e) => { if (!dragging || e.pointerType !== 'mouse') return; dragDX += e.clientX - dragLast[0]; dragDY += e.clientY - dragLast[1]; dragLast = [e.clientX, e.clientY]; };
  const onUp = () => { dragging = false; };
  canvas.addEventListener('pointerdown', onDown); addEventListener('pointermove', onMove); addEventListener('pointerup', onUp);
  const target = new T.Vector3(), look = new T.Vector3(), p = new T.Vector3(), tmp = new T.Vector3(), tq = new T.Quaternion();
  camera.position.set(x, 4.5, z - 10); camera.lookAt(x, 1, z + 7);
  const steerAxis = new T.Vector3(1, 0, 0), axisZ = new T.Vector3(0, 0, 1), yawAxis = new T.Vector3(0, 1, 0), q1 = new T.Quaternion(), q2 = new T.Quaternion();
  const doorWorld = () => tmp.copy(doorLocal).applyAxisAngle(yawAxis, a).add(v3.set(x, 0, z));
  function near() { const d = doorWorld(); return Math.hypot(wx - d.x, wz - d.z) < 3.5; }

  function oneShotWeight(tt, dur, fadeIn = 0.25, fadeOut = 0.5) { if (tt < 0) return 0; return clamp(Math.min(tt / fadeIn, (dur - tt) / fadeOut), 0, 1); }

  function update(dt) {
    dt = Math.min(dt, 0.06); clock += dt;
    if (input.pressed('reset')) flow.restart();
    if (input.pressed('music')) toggleMusic();
    const playing = flow.state === 'playing';
    const attract = flow.state === 'ready';
    hud.classList.toggle('attract', attract); touchFor(attract); $('.title').classList.toggle('gone', !attract); $('.title').classList.toggle('hit', attract);
    if (attract && (input.pressed('exit') || input.pressed('action') || input.pressed('start'))) { startMusic(); flow.restart(); }
    const v = input.vector(), brake = input.down('action');
    let speed = Math.hypot(vx, vz);
    const ready = !!(carMixer && senRoot);

    if (playing) {
      if (input.pressed('exit')) {
        if (mode === 'walk' && near()) mode = ready ? 'approach' : 'drive';
        else if (mode === 'drive') {
          // Getting out: slowly -> the full get-out animation while the car rolls to a stop;
          // fast -> the same animation sped up, then he loses his footing on the ice (see 'exiting').
          driftT = impactT = -1;
          if (ready && A.exit) {
            carMixer.stopAllAction(); A.exit.reset().setEffectiveWeight(1).play();
            fastExit = speed >= FAST_EXIT;
            if (fastExit) { A.exit.time = 0.6; A.exit.timeScale = 2.6; exitVel = [vx, vz]; } else A.exit.timeScale = 1;
            mode = 'exiting';
          } else { vx = vz = 0; mode = 'walk'; wx = x + 2.1 * Math.cos(a); wz = z - 2.1 * Math.sin(a); wheading = a; }
        }
      }
      if (mode === 'walk') {
        // Push where you want him to go (relative to the camera); he turns that way and walks.
        const c = Math.cos(camYaw), d = Math.sin(camYaw);
        const dx = -c * v.x + d * v.y, dz = d * v.x + c * v.y, mag = Math.min(1, Math.hypot(dx, dz));
        if (firstPerson) {
          // First person: the view is his facing. W/S forward and back along it, A/D step sideways.
          const fx = Math.sin(wheading), fz = Math.cos(wheading), sx = -Math.cos(wheading), sz = Math.sin(wheading);
          const m = Math.min(1, Math.hypot(v.x, v.y)), sp = (input.down('run') ? RUN_SPEED : WALK_SPEED) * (v.y < 0 ? 0.6 : 1);
          const mvx = (fx * v.y + sx * v.x), mvz = (fz * v.y + sz * v.x), ml = Math.hypot(mvx, mvz) || 1;
          walkSpeed = m > 0.12 ? sp * m : 0; walkTurn = 0;
          if (walkSpeed) { wx += mvx / ml * walkSpeed * dt; wz += mvz / ml * walkSpeed * dt; }
        } else if (mag > 0.12) {
          const want = Math.atan2(dx, dz), diff = Math.atan2(Math.sin(want - wheading), Math.cos(want - wheading));
          wheading += clamp(diff, -TURN_RATE * dt, TURN_RATE * dt);
          const along = Math.max(0, Math.cos(diff)); // pivot first on a sharp turn, then walk
          walkSpeed = (input.down('run') ? RUN_SPEED : WALK_SPEED) * mag * along * along;
          walkTurn = Math.abs(diff) > 0.25 ? 1 : 0;
        } else { walkSpeed = 0; walkTurn = 0; }
        if (!firstPerson) { wx += Math.sin(wheading) * walkSpeed * dt; wz += Math.cos(wheading) * walkSpeed * dt; }
        // Solid car: an oriented box around the body (plus his own radius); he slides along its sides.
        { const fx = Math.sin(a), fz = Math.cos(a), rx = Math.cos(a), rz = -Math.sin(a), dx0 = wx - x, dz0 = wz - z;
          const u = dx0 * fx + dz0 * fz, w = dx0 * rx + dz0 * rz, HL = 2.12 + 0.28, HW = 0.86 + 0.28;
          if (Math.abs(u) < HL && Math.abs(w) < HW) {
            const pu = HL - Math.abs(u), pw = HW - Math.abs(w);
            if (pu < pw) { wx += fx * Math.sign(u || 1) * pu; wz += fz * Math.sign(u || 1) * pu; } else { wx += rx * Math.sign(w || 1) * pw; wz += rz * Math.sign(w || 1) * pw; }
          } }
        for (const o of props) { const ox = wx - o.position.x, oz = wz - o.position.z, dd = Math.hypot(ox, oz), Rr = 0.85; if (dd < Rr && dd > 1e-4) { wx += ox / dd * (Rr - dd); wz += oz / dd * (Rr - dd); } }
      } else if (mode === 'approach') {
        // Walk round the car to the driver's door: via the nearest end if he is on the far side.
        const door = doorWorld().clone(); const fx = Math.sin(a), fz = Math.cos(a), rx = Math.cos(a), rz = -Math.sin(a);
        const u = (wx - x) * fx + (wz - z) * fz, w = (wx - x) * rx + (wz - z) * rz, ud = doorLocal.z, wd = doorLocal.x;
        const HLc = 2.12 + 0.55, HWc = 0.86 + 0.5; let tgt = door, viaCorner = false;
        if (Math.sign(w) !== Math.sign(wd)) {
          const uc = (u >= 0 ? 1 : -1) * HLc;
          const cu = Math.abs(u) < HLc - 0.05 ? uc : uc, cw = Math.abs(u) < HLc - 0.05 ? Math.sign(w || 1) * HWc : Math.sign(wd) * HWc;
          tgt = tmp.set(x + fx * cu + rx * cw, 0, z + fz * cu + rz * cw).clone(); viaCorner = true;
        } else if (Math.abs(u - ud) > 0.6 && Math.abs(w) < HWc - 0.1) {
          tgt = tmp.set(x + fx * u + rx * Math.sign(wd) * HWc, 0, z + fz * u + rz * Math.sign(wd) * HWc).clone(); viaCorner = true;
        }
        const dx = tgt.x - wx, dz = tgt.z - wz, dist = viaCorner ? Math.hypot(dx, dz) + 1 : Math.hypot(dx, dz);
        const dd = Math.hypot(dx, dz), step = Math.min(dd, 1.6 * dt); walkSpeed = 1.6; if (dd > 1e-4) { wx += dx / dd * step; wz += dz / dd * step; }
        const want = dist > 0.5 ? Math.atan2(dx, dz) : a;
        wheading += Math.atan2(Math.sin(want - wheading), Math.cos(want - wheading)) * dt60(10, dt);
        if (dist < 0.03) { followYaw = a; carOffset = Math.atan2(Math.sin(camYaw - a), Math.cos(camYaw - a)); toCar(); carMixer.stopAllAction(); A.entry.reset().setEffectiveWeight(1).play(); mode = 'entering'; }
      } else if (mode === 'bail') {
        bailT += dt; const bs = Math.hypot(bvx, bvz);
        const bs1 = Math.max(0, bs * Math.exp(-2.2 * dt) - 3 * dt); if (bs > 1e-4) { bvx *= bs1 / bs; bvz *= bs1 / bs; } // a short slide on the ice
        wx += bvx * dt; wz += bvz * dt; wheading += bspin * dt; bspin *= Math.exp(-1.2 * dt);
        if (bs > 2 && bailT > 0.3) emitSprayAt(wx, wz, Math.min(120, bs * 10), dt, bvx, bvz);
        if (bailT > 0.3 && bailT - dt <= 0.3) shake = Math.max(shake, 0.6);
        // fall (0–0.35 s), slide on his back, then get up once he has nearly stopped
        if (getUpT < 0 && bailT > 1.2 && bs < 0.35) getUpT = 0;
        if (getUpT >= 0) { getUpT += dt; if (getUpT > GETUP) { mode = 'walk'; getUpT = -1; body = KP.stand; } }
      } else if (mode === 'drive') {
        const acc = get('drive.accel', 30), top = get('drive.speed', 62), br = get('drive.brake', 1.85), grip = get('drive.grip', 0.82);
        const gas = Math.max(0, v.y), reverse = Math.max(0, -v.y), steer = v.x;
        // Heavy car on ice: rotation has inertia, so a slide keeps swinging until you catch it.
        const yawTarget = -steer * get('drive.turn', 1.43) * Math.min(1, speed * 0.18 + (gas + reverse) * 0.47) / (1 + Math.max(0, speed - 18) / 30);
        yawRate += (yawTarget - yawRate) * dt60(skid > 3 ? 1.3 : 3.2, dt); a += yawRate * dt;
        const fx = Math.sin(a), fz = Math.cos(a), rx = fz, rz = -fx;
        let forward = vx * fx + vz * fz, side = vx * rx + vz * rz;
        forward += (gas - reverse * 0.48) * acc * dt;
        const creep = (gas + reverse) * Math.max(0.75, Math.abs(forward) * 0.16); side += (0.32 + Math.sin(clock * 1.3) * 0.09) * creep * dt;
        side *= Math.exp(-grip * (brake && speed > 6 ? 0.25 : 1) * dt); forward *= Math.exp(-(brake ? br + 0.36 : 0.40) * dt); if (brake && speed < 6) side *= Math.exp(-br * dt);
        if (brake && speed > 6) yawRate += -steer * 0.9 * dt; // handbrake flick
        if (brake && !gas && !reverse && Math.hypot(forward, side) < 0.62) { forward = 0; side = 0; }
        if (!gas && !reverse && Math.abs(forward) + Math.abs(side) < 0.12) { forward = 0; side = 0; }
        speed = Math.hypot(forward, side); if (speed > top) { forward *= top / speed; side *= top / speed; }
        vx = forward * fx + side * rx; vz = forward * fz + side * rz;
        x += vx * dt; z += vz * dt; spin += forward * dt / 0.315; skid = Math.abs(side); total += speed * dt;
        // Bollards: bounce off, and a hard hit plays the side impact.
        for (const o of props) {
          const ox = x - o.position.x, oz = z - o.position.z, dd = Math.hypot(ox, oz), R = 1.75;
          if (dd < R && dd > 1e-4) {
            const nx = ox / dd, nz = oz / dd; x += nx * (R - dd); z += nz * (R - dd);
            const vn = vx * nx + vz * nz;
            if (vn < 0) { vx -= 1.55 * vn * nx; vz -= 1.55 * vn * nz; if (-vn > 2 && ready && A.impact) { A.drift?.stop(); driftT = -1; A.impact.reset().setEffectiveWeight(1).play(); impactT = 0; } shake = Math.min(1, -vn / 7); }
          }
        }
        cooldown -= dt;
        if (ready && A.drift && driftT < 0 && impactT < 0 && cooldown <= 0 && skid > 2.6 && speed > 5) { A.drift.reset().setEffectiveWeight(1).play(); driftT = 0; cooldown = 4; }
        if (z >= GATE_Z && Math.abs(x) < GATE_W - 0.4) flow.end({ win: true }); else if (z > GATE_Z + 20 || Math.abs(x) > 600 || z < -400) flow.end({ win: false });
      }
    }

    // ── title screen: a two-shot loop. 1: push in on Ippolit at the wheel. 2: endless drifting donuts.
    let shotCam = null;
    if (attract && mode === 'drive') {
      attractT += /face/.test(location.search) ? 0 : dt; const LOOP = 17, tt = attractT % LOOP, nshot = tt < 6.5 ? 0 : 1;
      const cutIn = tt < 0.5 || (tt > 6.5 && tt < 7) , cutOut = tt > 6.1 && tt < 6.5 || tt > LOOP - 0.4;
      $('.fade').style.opacity = cutOut ? 1 : 0; if (nshot !== shot) { shot = nshot; $('.cap').textContent = t(shot ? 'game.cap2' : 'game.cap1'); }
      if (shot === 0) { x = 0; z = 4; a = 0.25; vx = vz = 0; driftT = -1; }
      else {
        const th = (tt - 6.5) * 1.55, slip = 0.95; // spinning around the centre, nose tucked in
        x = ORBIT.cx + Math.sin(th) * ORBIT.r; z = ORBIT.cz + Math.cos(th) * ORBIT.r;
        const tang = th + Math.PI / 2; vx = Math.sin(tang) * ORBIT.r * 1.55; vz = Math.cos(tang) * ORBIT.r * 1.55; a = tang + slip; spin += 30 * dt; skid = 8;
        if (carMixer && A.drift && driftT < 0) { A.drift.reset().setEffectiveWeight(1).play(); A.drift.setLoop(T.LoopRepeat, Infinity); driftT = 0.3; }
      }
      if (shot === 0 && carMixer && A.drift && driftT < 0) { A.drift.stop(); A.drift.setLoop(T.LoopOnce, 1); }
      shotCam = tt;
    } else if (!attract) { attractT = 0; shot = -1; }

    if (mode !== 'drive' && mode !== 'entering' && (vx || vz)) {
      const sp0 = Math.hypot(vx, vz), sp1 = Math.max(0, sp0 * Math.exp(-1.6 * dt) - 7 * dt); vx *= sp1 / sp0; vz *= sp1 / sp0; if (sp1 < 0.15) vx = vz = 0;
      x += vx * dt; z += vz * dt; spin += (vx * Math.sin(a) + vz * Math.cos(a)) * dt / 0.315;
    }
    // ── animation ──
    speed = Math.hypot(vx, vz);
    if (ready && mode !== 'walk' && mode !== 'approach') {
      if (mode === 'exiting') {
        if (fastExit && A.exit.time >= 1.9) {
          carMixer.update(0); stripRootMotion(); senRoot.updateMatrixWorld(true);
          const wp = senRoot.getWorldPosition(new T.Vector3()), side = new T.Vector3(wp.x - x, 0, wp.z - z).normalize();
          carMixer.stopAllAction(); A.exit.timeScale = 1; toWalker(wp.x, wp.z, a + yawOf(senRoot.quaternion) - yawOf(senBind.q));
          bvx = exitVel[0] * 0.6 + side.x * 2.2; bvz = exitVel[1] * 0.6 + side.z * 2.2; bspin = (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.hypot(...exitVel) * 0.05);
          bailT = 0; getUpT = -1; mode = 'bail'; fastExit = false; shake = Math.min(1, Math.hypot(...exitVel) / 25);
        } else if (A.exit.time >= A.exit.getClip().duration - 0.001) {
          carMixer.update(0); stripRootMotion(); senRoot.updateMatrixWorld(true);
          const wp = senRoot.getWorldPosition(new T.Vector3());
          const heading = a + yawOf(senRoot.quaternion) - yawOf(senBind.q);
          carMixer.stopAllAction(); toWalker(wp.x, wp.z, heading); mode = 'walk';
        }
      } else if (mode === 'entering') {
        if (A.entry.time >= ENTRY_HANDOFF) { A.entry.paused = true; mode = 'drive'; entryW = 1; for (const k of ['idle', 'move']) A[k]?.reset().setEffectiveWeight(1).play(); for (const k of ['left', 'right']) if (A[k]) { A[k].reset().setEffectiveWeight(1).play(); A[k].paused = true; } }
      }
      if (mode === 'drive') {
        steerS += ((playing ? v.x : attract ? (shot === 1 ? -0.78 - Math.sin(clock * 3.4) * 0.22 : 0) : 0) - steerS) * dt60(attract ? 9 : 5, dt);
        if (driftT >= 0) { driftT += dt; if (attract) driftT = 0.5; else if (driftT >= A.drift.getClip().duration) { A.drift.stop(); driftT = -1; } }
        if (impactT >= 0) { impactT += dt; if (impactT >= A.impact.getClip().duration) { A.impact.stop(); impactT = -1; } }
        if (entryW > 0) { entryW = Math.max(0, entryW - dt / 0.45); A.entry.setEffectiveWeight(entryW); if (!entryW) A.entry.stop(); }
        const dW = driftT >= 0 ? oneShotWeight(driftT, A.drift.getClip().duration) * (speed > 1.5 ? 1 : 0.4) : 0;
        const iW = impactT >= 0 ? oneShotWeight(impactT, A.impact.getClip().duration, 0.08, 0.5) : 0;
        A.drift && A.drift.setEffectiveWeight(dW); A.impact && A.impact.setEffectiveWeight(iW);
        const oneShot = Math.min(1, Math.max(dW, iW) + entryW);
        const st = Math.abs(steerS), sw = Math.min(1, st * 1.4) * (1 - oneShot);
        for (const [k, on] of [['left', steerS < 0], ['right', steerS > 0]]) if (A[k]) { A[k].time = 0.15 + 1.25 * Math.min(1, st); A[k].setEffectiveWeight(on ? sw : 0); }
        const base = Math.max(0, 1 - sw - oneShot), m = clamp(speed / 5, 0, 1);
        A.idle?.setEffectiveWeight(base * (1 - m)); A.move?.setEffectiveWeight(base * m);
      }
      // Safety: some clip must always pose him in the car (a T-pose is never acceptable).
      if (senRoot.parent === carModel) {
        let wsum = 0; for (const k in A) if (A[k].isRunning() || A[k].paused) wsum += A[k].getEffectiveWeight();
        if (wsum < 0.05) { if (mode === 'entering') A.entry.setEffectiveWeight(1).play(); else if (mode === 'exiting') A.exit.setEffectiveWeight(1).play(); else { A.idle.reset().setEffectiveWeight(1).play(); A.move.reset().play(); } }
      }
      carMixer.update(mode === 'drive' ? dt * (0.8 + clamp(speed / 12, 0, 0.6)) : dt);
      stripRootMotion();
      const wantGrip = senRoot.parent === carModel && (mode === 'drive') ? 1 : 0;
      if (steerWheel && mode === 'drive') { steerWheel.quaternion.multiply(q1.setFromAxisAngle(steerAxis, -steerS * 1.9)); steerWheel.updateMatrixWorld(true); }
      ikW += (wantGrip - ikW) * dt60(6, dt); if (globalThis.__noGrip) ikW = 0; gripHands(ikW);
    }
    if (mode === 'bail') { walkSpeed = 0; walkTurn = 0; }
    if (walkMixer && (mode === 'walk' || mode === 'approach' || mode === 'bail')) {
      if (!walkAction.isRunning()) walkAction.play(); if (standAction && !standAction.isRunning()) standAction.play();
      // Natural cadence: the clip at about its own pace for a walk, quicker for a brisk walk.
      const stepRate = walkSpeed > 0.05 ? (walkSpeed > WALK_SPEED + 0.1 ? 2.0 : 1.34) : walkTurn * 0.95;
      const moving = stepRate > 0.2; walkW += ((moving ? 1 : 0) - walkW) * dt60(9, dt);
      walkAction.setEffectiveWeight(standAction ? walkW : 1); standAction?.setEffectiveWeight(1 - walkW);
      walkAction.timeScale = Math.max(stepRate, 0.7); walkMixer.update(dt);
      const pose = globalThis.__pose || (mode === 'bail' ? bailPose() : null);
      if (pose) applyPose(pose);
    }

    // ── place things ──
    exitNote = Math.max(0, exitNote - dt);
    car.holder.position.set(x, 0.007, z); car.holder.rotation.y = a;
    carFx.position.copy(car.holder.position); carFx.rotation.y = a;
    if (mode === 'drive' && wheels.length) for (let i = 0; i < wheels.length; i++) wheels[i].quaternion.copy(q1.setFromAxisAngle(yawAxis, i < 2 ? -steerS * 0.34 : 0)).multiply(q2.setFromAxisAngle(axisZ, spin));
    const onFoot = mode === 'walk' || mode === 'approach' || mode === 'bail';
    himLight.position.set(0, 2.2, 0).applyAxisAngle(yawAxis, 0); { const cdx = camera.position.x - wx, cdz = camera.position.z - wz, cl = Math.hypot(cdx, cdz) || 1, c = Math.cos(-wheading), sn = Math.sin(-wheading); const lx = cdx / cl * 1.4, lz = cdz / cl * 1.4; himLight.position.set(lx * c + lz * sn, 2.2, -lx * sn + lz * c); }
    walker.visible = onFoot || !senRoot; walker.position.set(wx, 0.007, wz); walker.rotation.y = wheading;
    applyBody();
    // lights: headlights on while someone is at the wheel, brake lamps brighten
    const faceShot = attract && shot === 0, lit = faceShot ? 0.12 : 1; // the lamps stay on when he gets out
    for (const h of heads) h.intensity += (HEAD_I * lit - h.intensity) * dt60(6, dt);
    const braking = brake && mode === 'drive';
    { const cfx = Math.sin(a), cfz = Math.cos(a), vxx = camera.position.x - x, vzz = camera.position.z - z, vl = Math.hypot(vxx, vzz) || 1, facing = (vxx * cfx + vzz * cfz) / vl;
      for (const h of halos) { const k = h.front ? clamp(facing * 1.7 - 0.35, 0, 1) * lit : clamp(-facing * 1.7 - 0.1, 0.12, 1) * (braking ? 1.6 : 1);
        h.sprite.material.opacity = k; h.sprite.scale.setScalar(h.base * (0.7 + 0.5 * k)); } }
    for (const tl of tails) tl.intensity = braking ? 60 : 22; dash.intensity = faceShot ? 1.6 : firstPerson && !onFoot ? 0.35 : 0.3; for (const m of headMats) m.emissiveIntensity = faceShot ? 0.6 : 2.2; for (const m of tailMats) m.emissiveIntensity = braking ? 9 : 4.5;
    ledMat.color.setRGB(0.45, 2.0 + Math.sin(clock * 2.2) * 0.5, 1.8 + Math.sin(clock * 2.2) * 0.45);
    gateLight.intensity = 16 + Math.sin(clock * 2.2) * 5;

    // motes drift around the camera
    const cx0 = camera.position.x, cz0 = camera.position.z;
    for (let i = 0; i < MOTES; i++) {
      const m = moteSeed[i];
      m.x += (0.35 + Math.sin(clock * 0.3 + m.p) * 0.25) * dt * m.s; m.z += Math.cos(clock * 0.21 + m.p) * 0.18 * dt * m.s; m.y += Math.sin(clock * 0.8 + m.p * 3) * 0.05 * dt;
      let px = ((m.x - cx0) % 44 + 66) % 44 - 22 + cx0, pz = ((m.z - cz0) % 44 + 66) % 44 - 22 + cz0;
      const tw = 0.55 + 0.45 * Math.sin(clock * 2.3 * m.s + m.p);
      mm.compose(mp.set(px, m.y, pz), mq, ms.setScalar(tw * m.s)); motes.setMatrixAt(i, mm);
    }
    motes.instanceMatrix.needsUpdate = true;

    // ── spray ──
    if ((mode === 'drive' && (playing || attract)) && (skid > 2.2 && speed > 3)) emitSpray(Math.min(160, skid * 22), dt, attract ? -1 : (vx * Math.cos(a) - vz * Math.sin(a)) > 0 ? 1 : -1);
    for (let i = 0; i < SPRAY; i++) { const q = sp[i]; if (q.life > 0) { q.life -= dt; q.vy -= 9 * dt; q.x += q.vx * dt; q.y = Math.max(0.02, q.y + q.vy * dt); q.z += q.vz * dt; q.vx *= 0.97; q.vz *= 0.97; }
      mm.compose(mp.set(q.x, q.life > 0 ? q.y : -50, q.z), mq, ms.setScalar(Math.max(0.01, q.life * 0.8))); spray.setMatrixAt(i, mm); }
    spray.instanceMatrix.needsUpdate = true;

    // ── camera: free orbit you drag (it stays where you leave it); V = first person; C = behind ──
    const lk = input.look();
    const dYaw = -(lk.x + dragDX * 0.006), dPitch = lk.y * 0.8 - dragDY * 0.004; dragDX = dragDY = 0;
    if (input.pressed('view')) { firstPerson = !firstPerson; fpLook = 0; camPitch = firstPerson ? 0 : 0.18; }
    if (input.pressed('recenter')) recenter = 1;
    const cx = onFoot ? wx : x, cz = onFoot ? wz : z;
    const fast = mode === 'drive' ? clamp(speed / 62, 0, 1) : 0;
    let headWorld = null;
    if (firstPerson && headFront && (mode === 'drive' || onFoot) && shotCam === null) {
      // Through his eyes. In the car, look around relative to the car; on foot, the view leads.
      if (onFoot) { wheading += dYaw; fpLook = 0; camYaw = wheading; } else fpLook = clamp(fpLook + dYaw, -2.3, 2.3);
      camPitch = clamp(camPitch + dPitch, -1.1, 1.0);
      const yaw = (onFoot ? wheading : a) + fpLook;
      headFront.updateWorldMatrix(true, false); headWorld = headFront.getWorldPosition(new T.Vector3());
      if (!onFoot && eyeLocal) { car.holder.updateMatrixWorld(true); headWorld = car.holder.localToWorld(eyeLocal.clone()); } // steady eye in the seat: the body can lean without the camera ending up in his arms
      const dir = tmp.set(Math.sin(yaw) * Math.cos(camPitch), Math.sin(camPitch), Math.cos(yaw) * Math.cos(camPitch));
      camera.position.copy(headWorld).addScaledVector(dir, 0.09); camera.position.y += 0.02;
      camera.lookAt(camera.position.x + dir.x, camera.position.y + dir.y, camera.position.z + dir.z);
      look.set(cx, 1, cz);
    } else {
      camPitch = clamp(camPitch + dPitch, -0.15, 1.1);
      if (onFoot) {
        camYaw += dYaw;
        if (recenter > 0) { camYaw += Math.atan2(Math.sin(wheading - camYaw), Math.cos(wheading - camYaw)) * dt60(6, dt); recenter -= dt; }
      } else {
        // In the car the camera rides with it, at whatever angle you dragged it to.
        carOffset += dYaw; if (recenter > 0) { carOffset *= Math.exp(-6 * dt); recenter -= dt; }
        let follow = a; if (mode === 'drive' && speed > 2) { const vel = Math.atan2(vx, vz); follow = a + Math.atan2(Math.sin(vel - a), Math.cos(vel - a)) * 0.45; }
        followYaw += Math.atan2(Math.sin(follow - followYaw), Math.cos(follow - followYaw)) * dt60(5, dt);
        camYaw = followYaw + carOffset;
      }
      const dist = onFoot ? 4.6 : mode === 'exiting' || mode === 'entering' ? 6.5 : 8.6 + fast * 4;
      const tH = onFoot ? 1.25 : 0.9;
      target.set(cx - Math.sin(camYaw) * Math.cos(camPitch) * dist, tH + Math.sin(camPitch) * dist + 0.6, cz - Math.cos(camYaw) * Math.cos(camPitch) * dist);
      camera.position.lerp(target, dt60(dragging ? 20 : 9, dt));
      p.set(cx, tH, cz); look.lerp(p, dt60(12, dt)); camera.lookAt(look);
    }
    shake = Math.max(0, shake - dt * 2.2);
    if (shake) camera.position.add(tmp.set((Math.random() - 0.5) * shake * 0.35, (Math.random() - 0.5) * shake * 0.25, 0));
    // Hide his head from inside it.
    if (shotCam !== null) {
      const tt = shotCam; car.holder.updateMatrixWorld(true);
      const head = headBone ? headBone.getWorldPosition(new T.Vector3()) : new T.Vector3(x, 1.1, z);
      if (shot === 0) {
        // Head-on: a slow push from out on the ice, through the windshield, onto his face.
        const k = T.MathUtils.smootherstep(tt / 6.5, 0, 1), fwd = new T.Vector3(Math.sin(a), 0, Math.cos(a));
        camera.position.copy(head).addScaledVector(fwd, T.MathUtils.lerp(10, 1.32, k)); camera.position.y += T.MathUtils.lerp(1.1, 0.06, k);
        camera.position.x += Math.sin(clock * 0.7) * 0.015; camera.position.y += Math.sin(clock * 0.9) * 0.012;
        camera.lookAt(head.x, head.y - 0.02, head.z);
        camera.fov = T.MathUtils.lerp(42, 24, k);
      } else {
        const th = (tt - 6.5) * 1.55 - 0.6, R2 = ORBIT.r + 4.2;
        camera.position.set(ORBIT.cx + Math.sin(th) * R2, 1.25 + Math.sin(tt * 0.7) * 0.3, ORBIT.cz + Math.cos(th) * R2);
        camera.position.x += Math.sin(clock * 3.1) * 0.05; camera.position.y += Math.sin(clock * 4.3) * 0.04;
        camera.lookAt(x, 0.75, z); camera.fov = 44;
      }
      camera.updateProjectionMatrix(); look.set(x, 0.94, z);
    } else { const f = (firstPerson ? 68 : 52) + (mode === 'drive' ? clamp(speed / 62, 0, 1) * (firstPerson ? 14 : 22) : 0); if (Math.abs(camera.fov - f) > 0.05) { camera.fov += (f - camera.fov) * dt60(3, dt); camera.updateProjectionMatrix(); } }

    if (globalThis.__camOverride) { camera.position.fromArray(__camOverride[0]); camera.lookAt(...__camOverride[1]); }
    if (carModel && ++glassTick % (phone ? 8 : 4) === 0) { const v0 = sedanRoot.visible; sedanRoot.visible = false; glassCam.update(renderer, scene); sedanRoot.visible = v0; }
    setMirrors(firstPerson && !onFoot && senRoot?.parent === carModel, senRoot?.parent === carModel && mode === 'drive');
    sky.position.copy(camera.position);
    ring.position.set(camera.position.x, 0, camera.position.z);
    ground.position.set(Math.round(camera.position.x / 15) * 15, -0.035, Math.round(camera.position.z / 15) * 15);

    // ── HUD ──
    const end = flow.state === 'over';
    $('.goal').textContent = t(end ? (flow.result?.win ? 'game.safe' : 'game.lost') : 'game.goal');
    $('button').hidden = flow.state === 'playing' || flow.state === 'paused';
    playT = playing ? playT + dt : 0; $('header').style.opacity = playing && playT > 7 ? 0 : 1; $('header').style.transition = 'opacity 1.2s';
    $('button').textContent = t(end ? 'game.retry' : 'game.enter');
    $('footer b').textContent = t(mode === 'bail' ? 'game.bail' : mode === 'exiting' ? 'game.exiting' : mode === 'entering' || mode === 'approach' ? 'game.entering' : onFoot ? (near() ? (input.mode === 'touch' ? 'game.neartouch' : 'game.near') : 'game.walk') : exitNote ? 'game.brake' : driftT >= 0 ? 'game.drift' : impactT >= 0 ? 'game.hit' : speed < 0.18 ? (input.mode === 'touch' ? 'game.stoptouch' : 'game.stop') : 'game.drift');
    $('footer span').textContent = t('game.speed', { n: Math.round((mode === 'bail' ? Math.hypot(bvx, bvz) : onFoot ? walkSpeed : speed) * 3.6) });
  }

  if (/dbg/.test(location.search)) globalThis.__g = { bone, get senRoot() { return senRoot; }, get walker() { return walker; }, get walkAction() { return walkAction; }, get walkMixer() { return walkMixer; }, toWalker: (...a) => toWalker(...a), startBail: () => { mode = 'bail'; bailT = 0; getUpT = -1; bvx = 0; bvz = 0; bspin = 0; }, handGap: () => rimInfo && ['Left', 'Right'].map(sd => { const h = bone(sd + 'Hand').getWorldPosition(new T.Vector3()), t = rimInfo.pts[sd === 'Left' ? rimInfo.left : 1 - rimInfo.left].clone().applyMatrix4(steerWheel.matrixWorld); return +h.distanceTo(t).toFixed(3); }), get rim() { return rimInfo; }, mirrors: () => mirrors.map(m => { const p = m.refl.target.getWorldPosition(new T.Vector3()), d = new T.Vector3(0, 0, 1).applyQuaternion(m.refl.target.getWorldQuaternion(new T.Quaternion())); return [m.mesh.userData?.name || m.mesh.type, p.toArray().map(v => +v.toFixed(2)), d.toArray().map(v => +v.toFixed(2)), m.mesh.material === m.fpMat]; }), setVel: (sp) => { vx = Math.sin(a) * sp; vz = Math.cos(a) * sp; }, renderer, scene, heads, ground, get st() { return { wx, wz, wheading, camYaw, footYaw, footOffset, x, z, a, mode, cam: camera.position.toArray(), look: look.toArray(), walker: walker.position.toArray(), sen: senRoot && senRoot.getWorldPosition(new T.Vector3()).toArray() }; }, setMode: (m) => (mode = m), T };
  update(0.016);
  return {
    update,
    save() {
      const walking = mode === 'walk' || mode === 'approach' || mode === 'bail';
      return { drive: { x, z, a, vx, vz, wx, wz, wheading, walking }, check: { speed: Math.hypot(vx, vz), slide: skid, total, mode, carLoaded: !!carModel, clips: Object.keys(A) } };
    },
    dispose() {
      off(); if (typeof lang === 'function') lang(); hud.remove(); theme.pause(); theme.src = '';
      GESTURES.forEach(g => removeEventListener(g, startMusic, true)); canvas.removeEventListener('pointerdown', onDown); removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('keydown', startMusic);
      reflection.dispose?.(); scene.remove(carFx, walker, motes, ring);
    },
  };
}
