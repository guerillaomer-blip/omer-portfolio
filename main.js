import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const DATA = window.PORTFOLIO;
const ORDER = Object.keys(DATA); // order comes from tools/categories.json via tools/sync.py
const CATS = ORDER.filter(k => DATA[k] && DATA[k].items.length).map(slug => ({ slug, ...DATA[slug] }));
const PROJECTS = CATS.filter(c => c.slug !== 'showreel');
const $ = s => document.querySelector(s);
const isTouch = matchMedia('(hover:none)').matches;
const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- pick cards for 3D (balanced across categories) ---------- */
const MAX_CARDS = isTouch ? 44 : 54;
const cardsData = [];
{
  const pools = CATS.map(c => c.items.map((it, i) => ({ ...it, cat: c, i })));
  let added = true;
  while (cardsData.length < MAX_CARDS && added) {
    added = false;
    for (const p of pools) {
      if (p.length && cardsData.length < MAX_CARDS) { cardsData.push(p.shift()); added = true; }
    }
  }
}
$('#counterAll').textContent = String(CATS.reduce((a, c) => a + c.items.length, 0));

/* ---------- loader ---------- */
const loaderStack = $('#loaderStack');
const loaderImgs = cardsData.slice(0, 14).map(c => {
  const im = new Image(); im.src = c.src; loaderStack.appendChild(im); return im;
});
let loaderIdx = 0, loaderTimer = null;
function startFlip() {
  if (loaderTimer) return;
  loaderTimer = setInterval(() => {
    loaderImgs.forEach(i => i.classList.remove('on'));
    loaderImgs[loaderIdx++ % loaderImgs.length].classList.add('on');
  }, 140);
}
function stopFlip() { clearInterval(loaderTimer); loaderTimer = null; }
startFlip();

/* ---------- three setup ---------- */
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 100);
const camBaseZ = () => (innerWidth < 860 ? 17 : 16);
camera.position.set(0, 0, camBaseZ());

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.AmbientLight(0xffe8dc, 0.5));
const key = new THREE.DirectionalLight(0xfff1e6, 2.2); key.position.set(4, 6, 8); scene.add(key);
const redRim = new THREE.PointLight(0xff3a2a, 60, 30, 1.6); redRim.position.set(-5, 1.5, -2); scene.add(redRim);
const redFill = new THREE.PointLight(0xd9473b, 25, 20, 1.6); redFill.position.set(5, -3, 4); scene.add(redFill);

/* chrome centerpiece: twisted stack of rounded blocks */
const chrome = new THREE.Group();
{
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 3.6 });
  const geo = new RoundedBoxGeometry(1.5, 0.34, 0.8, 4, 0.1);
  const N = 18;
  for (let i = 0; i < N; i++) {
    const m = new THREE.Mesh(geo, mat);
    const t = i / (N - 1);
    m.position.y = (t - 0.5) * 6.2;
    m.rotation.y = t * Math.PI * 1.6;
    m.position.x = Math.sin(t * Math.PI * 2) * 0.35;
    m.scale.x = 0.7 + Math.sin(t * Math.PI) * 0.6;
    m.userData.base = { ry: m.rotation.y, t };
    chrome.add(m);
  }
  // glossy orbit ring
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.05, 16, 160), mat);
  ring.rotation.x = Math.PI / 2.3;
  ring.userData.ring = true;
  chrome.add(ring);
}
scene.add(chrome);

/* Sony FX2 centrepiece (GLB). The chrome stack above is the fallback until it loads. */
const fx2 = new THREE.Group();
fx2.visible = false;
scene.add(fx2);
new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('assets/fx2/fx2.glb?v=2', gltf => {
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.sub(center);
  const k = 5.0 / Math.max(size.x, size.y, size.z);
  const holder = new THREE.Group();
  holder.add(model); holder.scale.setScalar(k);
  model.traverse(o => {
    if (o.isMesh && o.material) {
      o.material.envMapIntensity = 1.6;
      // the real FX2 body is matte magnesium: tame any over-metallic PBR guess
      if ('metalness' in o.material) { o.material.metalness = Math.min(o.material.metalness ?? 0, 0.35); }
      if ('roughness' in o.material) { o.material.roughness = Math.max(o.material.roughness ?? 0.6, 0.42); }
      if (o.material.metalnessMap) { o.material.metalnessMap = null; o.material.metalness = 0.25; }
      o.material.needsUpdate = true;
    }
  });
  fx2.add(holder);
  fx2.visible = true; chrome.visible = false;
}, undefined, () => { /* keep fallback */ });

/* cards */
const loader = new THREE.TextureLoader();
const cardGroup = new THREE.Group();
scene.add(cardGroup);
const cards = [];
const CARD_H = 1.45;
let loaded = 0;
const total = cardsData.length;

cardsData.forEach((d, idx) => {
  const aspect = d.w / d.h;
  const w = CARD_H * Math.min(Math.max(aspect, 0.56), 1.78);
  const geo = new THREE.PlaneGeometry(w, CARD_H);
  const mat = new THREE.MeshBasicMaterial({ color: 0x1d1816, side: THREE.DoubleSide, transparent: true, opacity: 0, toneMapped: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData = { d, idx, target: new THREE.Vector3(), targetQ: new THREE.Quaternion(), hover: 0 };
  mesh.position.set((Math.random() - .5) * 2, (Math.random() - .5) * 2, -8);
  cardGroup.add(mesh);
  cards.push(mesh);
  loader.load(d.src, tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
    tick();
  }, undefined, tick);
});
function tick() {
  loaded++;
  const p = Math.round(loaded / total * 100);
  $('#loaderCount').textContent = `[${String(p).padStart(3, '0')}]`;
  if (loaded >= total) finishLoading();
}
/* Intro screen stays until the visitor presses REC; the corner REC brings it back. */
let ready = false, inSite = false;
const loaderEl = $('#loader'), recStart = $('#recStart'), recHome = $('#recHome');
function finishLoading() {
  if (ready) return; ready = true;
  recStart.disabled = false;
  $('#recHint').innerHTML = 'BAŞLAMAK İÇİN BAS<span class="en-part">PRESS TO START</span>';
  if (!inSite) recStart.focus({ preventScroll: true });
}
setTimeout(finishLoading, 9000); // safety: never keep REC locked on a slow connection
function enterSite() {
  if (!ready || inSite) return;
  inSite = true;
  loaderEl.classList.add('done');
  stopFlip();
  introT = 0; introStart = 0;          // cards fly out from the centre
  tcStart = performance.now();          // the timecode starts "recording"
}
function backToStart() {
  if (!inSite) return;
  inSite = false;
  if (location.hash && location.hash !== '#/') location.hash = '#/';
  closeLightbox(true);
  introT = -1; introStart = 0;          // cards gather back to the centre
  tcStart = 0;
  loaderEl.classList.remove('done');
  startFlip();
  setTimeout(() => recStart.focus({ preventScroll: true }), 80);   // after the screen becomes visible
}
recStart.addEventListener('click', enterSite);
/* size + place the REC button under the "ğc" of İğci (min width keeps the label readable) */
function placeRec() {
  const gc = $('#ldGc'), side = recStart.parentElement;
  if (!gc || !side) return;
  const g = gc.getBoundingClientRect(), sd = side.getBoundingClientRect();
  if (!g.width) return;
  recStart.style.setProperty('--rec-w', '0px');
  const w = Math.max(g.width, innerWidth < 860 ? 150 : 120);
  recStart.style.setProperty('--rec-w', w + 'px');
  recStart.style.setProperty('--rec-x', Math.max(0, g.left + g.width / 2 - sd.left - w / 2) + 'px');
}
document.fonts.ready.then(placeRec);
addEventListener('resize', placeRec);
placeRec();
recHome.addEventListener('click', backToStart);
addEventListener('keydown', e => {
  if (!inSite && ready && (e.key === 'Enter' || e.key === ' ') && document.activeElement !== recStart) { e.preventDefault(); enterSite(); }
});

/* ---------- layouts ---------- */
let mode = 'spiral';
let scrollY = 0, scrollTarget = 0;   // used by spiral & wall
let rot = 0, rotVel = 0;             // used by rings
const tmpObj = new THREE.Object3D();

function layout() {
  const n = cards.length;
  const narrow = innerWidth < 860;
  cards.forEach((c, i) => {
    let x, y, z, ry = 0;
    if (mode === 'rings') {
      const rows = 5, perRow = Math.ceil(n / rows);
      const row = Math.floor(i / perRow), k = i % perRow;
      const R = (narrow ? 3.7 : 6.6) + (row % 2) * (narrow ? 0.5 : 0.8);
      const a = (k / perRow) * Math.PI * 2 + row * 0.55;
      x = Math.sin(a) * R; z = Math.cos(a) * R; y = (row - (rows - 1) / 2) * (narrow ? 1.9 : 2.25);
      ry = a;
      c.userData.angle = a; c.userData.R = R;
    } else if (mode === 'spiral') {
      const a = i * 0.42;
      const R = narrow ? 3.4 : 5.6;
      x = Math.sin(a) * R; z = Math.cos(a) * R; y = -i * 0.34 + n * 0.17;
      ry = a;
      c.userData.angle = a; c.userData.R = R;
    } else { // wall: curved grid
      const cols = narrow ? 2 : 6;
      const col = i % cols, row = Math.floor(i / cols);
      const spacing = narrow ? 2.1 : 2.85;
      const a = (col - (cols - 1) / 2) * (spacing / 13);
      x = Math.sin(a) * 13; z = Math.cos(a) * 13 - 13 + 3.5; y = -row * (narrow ? 1.35 : 1.75) + 2.4;
      ry = a;
    }
    c.userData.base = { x, y, z, ry };
  });
  scrollY = scrollTarget = 0;
}
layout();

function setMode(m) {
  if (m === mode) return;
  mode = m;
  document.querySelectorAll('.modes button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  movePill();
  layout();
}
function movePill() {
  const btn = document.querySelector(`.modes button[data-mode="${mode}"]`);
  const pill = $('#modesPill');
  pill.style.width = btn.offsetWidth + 'px';
  pill.style.transform = `translateX(${btn.offsetLeft - 4}px)`;
}
document.querySelectorAll('.modes button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
requestAnimationFrame(movePill);
addEventListener('load', movePill);

/* ---------- input ---------- */
const mouse = new THREE.Vector2(-9, -9);
let px = innerWidth / 2, py = innerHeight / 2;
let dragging = false, dragMoved = 0, lastX = 0, lastY = 0;
const cursor = $('#cursor'), label = $('#label');

canvas.addEventListener('pointerdown', e => {
  dragging = true; dragMoved = 0; lastX = e.clientX; lastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
addEventListener('pointerup', e => {
  if (dragging && dragMoved < 6 && e.target === canvas) clickCard();
  dragging = false;
});
addEventListener('pointermove', e => {
  px = e.clientX; py = e.clientY;
  document.body.classList.add('moved');
  mouse.x = (px / innerWidth) * 2 - 1; mouse.y = -(py / innerHeight) * 2 + 1;
  cursor.style.transform = `translate(${px}px,${py}px)`;
  label.style.left = px + 'px'; label.style.top = py + 'px';
  if (dragging) {
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    if (mode === 'rings') rotVel += dx * 0.0009;
    else scrollTarget -= dy * 0.02;
    if (mode === 'spiral') rotVel += dx * 0.0006;
    lastX = e.clientX; lastY = e.clientY;
    if (e.pointerType === 'touch') { mouse.set(-9, -9); }
  }
});
addEventListener('wheel', e => {
  if (document.body.classList.contains('panel-open') || lb.classList.contains('open')) return;
  const d = e.deltaY + e.deltaX;
  if (mode === 'rings') rotVel += d * 0.00018;
  else scrollTarget += d * 0.006;
}, { passive: true });

function clampScroll() {
  const n = cards.length;
  if (mode === 'spiral') scrollTarget = Math.max(-n * 0.17 + 1, Math.min(n * 0.17 - 1, scrollTarget));
  if (mode === 'wall') {
    const cols = innerWidth < 860 ? 2 : 6;
    const rows = Math.ceil(n / cols);
    scrollTarget = Math.max(0, Math.min(rows * (innerWidth < 860 ? 1.35 : 1.75) - 4, scrollTarget));
  }
}

/* ---------- raycast / hover ---------- */
const ray = new THREE.Raycaster();
let hovered = null;
function updateHover() {
  if (isTouch || document.body.classList.contains('panel-open')) { setHover(null); return; }
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(cards, false)[0];
  setHover(hit ? hit.object : null);
}
function setHover(c) {
  if (c === hovered) return;
  hovered = c;
  if (c) {
    const d = c.userData.d;
    $('#labelTitle').textContent = d.cat.title;
    $('#labelSub').textContent = `${d.cat.sub} · ${d.type === 'video' ? 'Film' : 'Fotoğraf'}`;
    label.classList.add('show'); cursor.classList.add('hover');
  } else {
    label.classList.remove('show'); cursor.classList.remove('hover');
  }
}
function clickCard() {
  let target = hovered;
  if (isTouch || !target) {
    ray.setFromCamera(new THREE.Vector2((lastX / innerWidth) * 2 - 1, -(lastY / innerHeight) * 2 + 1), camera);
    const hit = ray.intersectObjects(cards, false)[0];
    target = hit ? hit.object : null;
  }
  if (!target) return;
  const d = target.userData.d;
  if (d.cat.slug === 'showreel') location.hash = '#/showreel';
  else location.hash = `#/work/${d.cat.slug}`;
}

/* ---------- animation loop ---------- */
let introT = -1, introStart = 0, tcStart = 0;
const clock = new THREE.Clock();
const easeOut = t => 1 - Math.pow(1 - t, 3);
function animate() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  if (!dragging && !reduce) rotVel += (mode === 'rings' ? 0.00012 : mode === 'spiral' ? 0.0001 : 0);
  rot += rotVel; rotVel *= 0.92;
  clampScroll();
  scrollY += (scrollTarget - scrollY) * 0.08;

  if (introT >= 0 && introT < 1) { if (!introStart) introStart = performance.now(); introT = Math.min(1, (performance.now() - introStart) / 1800); }
  const intro = introT < 0 ? 0 : easeOut(introT);

  cards.forEach((c, i) => {
    const b = c.userData.base;
    let x = b.x, y = b.y, z = b.z, ry = b.ry;
    if (mode === 'rings') {
      const a = c.userData.angle + rot * (Math.floor(i / Math.ceil(cards.length / 5)) % 2 ? -1 : 1);
      x = Math.sin(a) * c.userData.R; z = Math.cos(a) * c.userData.R; ry = a;
      y += Math.sin(t * 0.6 + i) * 0.06;
    } else if (mode === 'spiral') {
      const a = c.userData.angle + rot * 3;
      x = Math.sin(a) * c.userData.R; z = Math.cos(a) * c.userData.R; ry = a;
      y += scrollY;
    } else {
      y += scrollY;
    }
    // intro: fly from center
    const s = 0.25 + 0.75 * intro;
    x *= s; z = z * s; y *= s;
    c.userData.target.set(x, y, z);
    tmpObj.rotation.set(0, ry, 0); tmpObj.updateMatrix();
    c.userData.targetQ.setFromRotationMatrix(tmpObj.matrix);

    const kf = 1 - Math.pow(1 - 0.075, dt * 60);
    c.position.lerp(c.userData.target, kf);
    c.quaternion.slerp(c.userData.targetQ, Math.min(1, kf * 1.35));
    const h = c === hovered ? 1 : 0;
    c.userData.hover += (h - c.userData.hover) * 0.15;
    const sc = (innerWidth < 860 ? 0.72 : 1) * (1 + c.userData.hover * 0.12);
    c.scale.set(sc, sc, sc);
    // depth fade: cards behind the centre get dimmer
    const depth = THREE.MathUtils.clamp((c.position.z + 6) / 10, 0.28, 1);
    const shade = 0.62 + 0.38 * depth;
    if (c.material.map) c.material.color.setScalar(shade);
    c.material.opacity += ((c.material.map ? (0.78 + 0.22 * depth) : 0.4) * intro - c.material.opacity) * 0.08;
  });

  // chrome
  chrome.children.forEach(m => {
    if (m.userData.ring) { m.rotation.z = t * 0.25; m.rotation.x = Math.PI / 2.3 + Math.sin(t * 0.4) * 0.2; return; }
    const { ry, t: k } = m.userData.base;
    m.rotation.y = ry + Math.sin(t * 0.7 + k * 4) * 0.5 + t * 0.15;
  });
  chrome.rotation.y = rot * 0.5;
  // FX2: slow turntable + drag influence + gentle float
  fx2.rotation.y = t * 0.28 + rot * 0.8;
  fx2.rotation.x = Math.sin(t * 0.4) * 0.08 - 0.08;
  fx2.position.y = mode === 'wall' ? -40 : Math.sin(t * 0.6) * 0.12;
  fx2.scale.setScalar((innerWidth < 860 ? 0.55 : 1) * (0.3 + 0.7 * intro));
  redRim.position.x = Math.sin(t * 0.3) * 6; redRim.position.z = Math.cos(t * 0.3) * 6 - 1;
  chrome.position.y = mode === 'wall' ? -40 : Math.sin(t * 0.5) * 0.15;
  chrome.scale.setScalar((innerWidth < 860 ? 0.72 : 1) * (0.3 + 0.7 * intro));

  // camera parallax
  const tx = (mouse.x > -2 ? mouse.x : 0) * 0.8, ty = (mouse.y > -2 ? mouse.y : 0) * 0.5;
  camera.position.x += (tx - camera.position.x) * 0.04;
  camera.position.y += (ty - camera.position.y) * 0.04;
  const zTarget = camBaseZ() + (mode === 'wall' ? -2 : 0);
  camera.position.z += (zTarget - camera.position.z) * 0.05;
  camera.lookAt(0, innerWidth < 860 ? -2.4 : 0, mode === 'wall' ? 2 : 0);

  updateHover();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  layout(); movePill();
});

/* ---------- panels & routing ---------- */
const panels = { works: $('#panel-works'), project: $('#panel-project'), about: $('#panel-about'), contact: $('#panel-contact') };

// works list
const worksList = $('#worksList');
const preview = $('#worksPreview');
PROJECTS.forEach((c, i) => {
  const li = document.createElement('li');
  const vids = c.items.filter(x => x.type === 'video').length;
  const imgs = c.items.length - vids;
  const parts = [];
  if (vids) parts.push(`${vids} film`);
  if (imgs) parts.push(`${imgs} fotoğraf`);
  li.innerHTML = `<a href="#/work/${c.slug}"><span class="n">${String(i + 1).padStart(2, '0')}</span><span class="t">${c.title}<small>${c.sub} — ${c.line || ''}</small></span><span class="c">${c.clients || ''}<span class="mono">${parts.join(' · ')}</span></span></a>`;
  const a = li.querySelector('a');
  a.addEventListener('mouseenter', () => { preview.src = c.items[0].src; preview.classList.add('show'); });
  a.addEventListener('mouseleave', () => preview.classList.remove('show'));
  worksList.appendChild(li);
});
panels.works.addEventListener('mousemove', e => { preview.style.left = e.clientX + 'px'; preview.style.top = e.clientY + 'px'; });

function openProject(slug) {
  const c = DATA[slug]; if (!c) return;
  const idx = PROJECTS.findIndex(p => p.slug === slug);
  $('#projTitle').textContent = c.title;
  $('#projSub').textContent = `› ${String(idx + 1).padStart(2, '0')} _ ${c.sub}`;
  $('#projEn').textContent = c.line || '';
  $('#projClients').textContent = c.clients || '';
  const vids = c.items.filter(x => x.type === 'video').length;
  $('#projCount').textContent = `${c.items.length} iş${vids ? ` · ${vids} film` : ''}`;
  const grid = $('#projGrid'); grid.innerHTML = '';
  c.items.forEach((it, i) => {
    const el = document.createElement('div');
    el.className = 'tile';
    el.innerHTML = `<img src="${it.src}" alt="${c.title} ${i + 1}" loading="lazy" width="${it.w}" height="${it.h}"><span class="idx">${String(i + 1).padStart(2, '0')}</span>${it.type === 'video' ? '<span class="play">PLAY</span>' : ''}`;
    el.addEventListener('click', () => openLightbox(c.items, i, c.title));
    grid.appendChild(el);
  });
  const prev = PROJECTS[(idx - 1 + PROJECTS.length) % PROJECTS.length];
  const next = PROJECTS[(idx + 1) % PROJECTS.length];
  $('#projPrev').href = `#/work/${prev.slug}`; $('#projPrev').textContent = `← ${prev.title}`;
  $('#projNext').href = `#/work/${next.slug}`; $('#projNext').textContent = `${next.title} →`;
  panels.project.scrollTop = 0;
}

function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  document.body.classList.remove('menu-open');
  closeLightbox(true);
  let open = null;
  if (h === '/works') open = 'works';
  else if (h === '/about' || h === '/studio') open = 'about';
  else if (h === '/contact') open = 'contact';
  else if (h.startsWith('/work/')) { openProject(h.split('/')[2]); open = 'project'; }
  else if (h === '/showreel') {
    const reel = DATA.showreel?.items;
    if (reel?.length) openLightbox(reel, 0, 'Showreel', true);
  }
  Object.entries(panels).forEach(([k, el]) => el.classList.toggle('open', k === open));
  document.body.classList.toggle('panel-open', !!open);
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + h || (h.startsWith('/work/') && a.getAttribute('href') === '#/works')));
}
addEventListener('hashchange', route);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { location.hash = '#/'; }));
$('#menuBtn').addEventListener('click', () => document.body.classList.toggle('menu-open'));

/* ---------- lightbox ---------- */
const lb = $('#lightbox'), stage = $('#lbStage');
let lbItems = [], lbIdx = 0, lbTitle = '', lbFromRoute = false;
function ccvUrl(id) { return `https://www-ccv.adobe.io/v1/player/ccv/${id}/embed?bgcolor=%23191919&lazyLoading=false&api_key=BehancePro2View&autoplay=true`; }
function renderLb() {
  const it = lbItems[lbIdx];
  stage.classList.toggle('portrait', it.h > it.w);
  stage.innerHTML = it.type === 'video'
    ? `<iframe src="${ccvUrl(it.id)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="${lbTitle}"></iframe>`
    : `<img src="${it.src}" alt="${lbTitle}">`;
  if (it.type !== 'video') stage.classList.remove('portrait');
  $('#lbCap').textContent = `${lbTitle} — ${String(lbIdx + 1).padStart(2, '0')} / ${String(lbItems.length).padStart(2, '0')}`;
  $('#lbPrev').style.display = $('#lbNext').style.display = lbItems.length > 1 ? '' : 'none';
}
function openLightbox(items, i, title, fromRoute = false) {
  lbItems = items; lbIdx = i; lbTitle = title; lbFromRoute = fromRoute;
  renderLb(); lb.classList.add('open'); lb.setAttribute('aria-hidden', 'false');
}
function closeLightbox(silent) {
  if (!lb.classList.contains('open')) return;
  lb.classList.remove('open'); lb.setAttribute('aria-hidden', 'true');
  stage.innerHTML = '';
  if (!silent && lbFromRoute) location.hash = '#/';
}
$('#lbClose').addEventListener('click', () => closeLightbox());
lb.addEventListener('click', e => { if (e.target === lb) closeLightbox(); });
$('#lbPrev').addEventListener('click', () => { lbIdx = (lbIdx - 1 + lbItems.length) % lbItems.length; renderLb(); });
$('#lbNext').addEventListener('click', () => { lbIdx = (lbIdx + 1) % lbItems.length; renderLb(); });
addEventListener('keydown', e => {
  if (lb.classList.contains('open')) {
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowRight') $('#lbNext').click();
    if (e.key === 'ArrowLeft') $('#lbPrev').click();
  } else if (e.key === 'Escape' && document.body.classList.contains('panel-open')) location.hash = '#/';
});

route();

/* ---------- timecode (24fps), runs from the moment REC is pressed ---------- */
const tcEl = $('#tc');
setInterval(() => {
  const f = tcStart ? Math.floor((performance.now() - tcStart) / 1000 * 24) : 0;
  const ff = f % 24, ss = Math.floor(f / 24) % 60, mm = Math.floor(f / 1440) % 60, hh = Math.floor(f / 86400);
  tcEl.textContent = [hh, mm, ss, ff].map(n => String(n).padStart(2, '0')).join(':');
}, 1000 / 24);
