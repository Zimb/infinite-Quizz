/* ═══════════════════════════════════════════════════════
   INFINITE QUIZZ — 3D Vertical Carousel (Three.js ESM)
   Slot-machine drum viewed face-on.
   Exported to window.Carousel3D for use by client.js.
═══════════════════════════════════════════════════════ */

import * as THREE from 'three';

/* ── Config ─────────────────────────────────────────── */
  const SLOT_H    = 80;     // height of one slot (world units)
  const SLOT_W    = 520;    // width
  const SLOT_D    = 30;     // depth
  const SLOT_GAP  = 16;     // gap between slots
  const RADIUS    = 10;     // corner radius
  const VISIBLE   = 7;      // number of slots visible (odd)
  const STEP      = SLOT_H + SLOT_GAP;

  /* ── State ───────────────────────────────────────── */
  let renderer, scene, camera, animId;
  let slots       = [];     // THREE.Mesh[]
  let labels      = [];     // { canvas, texture, mesh }[]
  let themes      = [];     // string[]
  let offset      = 0;      // current scroll offset (world units)
  let velocity    = 0;      // spinning velocity
  let targetOffset= 0;
  let spinning    = false;
  let onDone      = null;   // callback(theme, index)
  let mounted     = false;
  let centerIdx   = 0;      // which theme index is centred

  const COLORS = [
    0x7c3aed, 0x0ea5e9, 0x10b981, 0xf59e0b,
    0xef4444, 0xec4899, 0x6366f1, 0x14b8a6,
    0xf97316, 0x84cc16, 0xa855f7, 0x38bdf8,
  ];

  /* ── Build rounded-box geometry (manual, no addon needed) ── */
  function makeRoundedBox(w, h, d, r, segs = 3) {
    // Use a BoxGeometry and fake rounding via a shader trick —
    // actually just use a plain BoxGeometry for simplicity and
    // add visual rounding through the material's slight bevel.
    // For genuine rounding we build a custom shape via LatheGeometry
    // … but the easiest cross-browser approach: use a BoxGeometry
    // with slightly bevelled look from a normal map isn't needed —
    // THREE.js >= 0.150 has RoundedBoxGeometry as an addon.
    // We'll create it manually:
    const shape = new THREE.Shape();
    const x = -w / 2, y = -h / 2;
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y,     x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x,     y + h, x,     y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y,         x + r, y);

    const extrudeSettings = {
      depth: d,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: r * 0.6,
      bevelThickness: r * 0.6,
    };
    return new THREE.ExtrudeGeometry(shape, extrudeSettings);
  }

  /* ── Create a canvas texture with the theme text ── */
  function makeLabel(text, bgColor) {
    const W = 1024, H = 160;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');

    // Transparent background (colour comes from the mesh)
    ctx.clearRect(0, 0, W, H);

    // Text
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Fit text — shrink font until it fits
    let fontSize = 52;
    ctx.font = `bold ${fontSize}px Segoe UI, system-ui, sans-serif`;
    while (ctx.measureText(text).width > W - 80 && fontSize > 22) {
      fontSize -= 2;
      ctx.font = `bold ${fontSize}px Segoe UI, system-ui, sans-serif`;
    }
    // If still too long, word-wrap into two lines
    if (ctx.measureText(text).width > W - 80) {
      const words = text.split(' ');
      const mid = Math.ceil(words.length / 2);
      const line1 = words.slice(0, mid).join(' ');
      const line2 = words.slice(mid).join(' ');
      ctx.fillText(line1, W / 2, H / 2 - fontSize * 0.6);
      ctx.fillText(line2, W / 2, H / 2 + fontSize * 0.6);
    } else {
      ctx.fillText(text, W / 2, H / 2);
    }

    const texture = new THREE.CanvasTexture(cv);
    return texture;
  }

  /* ── Build the scene ─────────────────────────────── */
  function buildScene(themeList) {
    themes = themeList;
    const n = themes.length;

    // Clear previous meshes
    slots.forEach(m => scene.remove(m));
    labels.forEach(l => { l.texture.dispose(); scene.remove(l.mesh); });
    slots = [];
    labels = [];

    const geo = makeRoundedBox(SLOT_W, SLOT_H, SLOT_D, RADIUS);

    for (let i = 0; i < n; i++) {
      const col = COLORS[i % COLORS.length];
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.35,
        metalness: 0.15,
        emissive: new THREE.Color(col).multiplyScalar(0.25),
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      slots.push(mesh);

      // Label plane on top of the box
      const tex = makeLabel(themes[i], col);
      const lmat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
      });
      const lmesh = new THREE.Mesh(
        new THREE.PlaneGeometry(SLOT_W - 20, SLOT_H - 10),
        lmat
      );
      lmesh.position.z = SLOT_D * 0.5 + 6;
      scene.add(lmesh);
      labels.push({ texture: tex, mesh: lmesh });
    }
  }

  /* ── Position all slots for a given offset ──────── */
  function layoutSlots(off) {
    const n = themes.length;
    const half = Math.floor(VISIBLE / 2);

    for (let i = 0; i < n; i++) {
      const mesh  = slots[i];
      const lmesh = labels[i].mesh;

      // World y position: slot i should be at i*STEP, scroll by off
      let y = i * STEP - off;

      // Wrap into visible window (modulo scroll on a drum)
      // Centre the window around y=0
      const total = n * STEP;
      y = ((y + total * 100) % total);       // 0..total
      if (y > total / 2) y -= total;         // -total/2..total/2

      // Distance from centre
      const dist   = Math.abs(y) / STEP;     // in slot units
      const visible = dist < (VISIBLE / 2 + 0.6);

      if (!visible) {
        mesh.visible  = false;
        lmesh.visible = false;
        continue;
      }

      mesh.visible  = true;
      lmesh.visible = true;

      // Scale: shrink slots further from centre (drum perspective)
      const t     = Math.max(0, 1 - dist / (VISIBLE / 2));
      const scale = 0.42 + 0.58 * t;       // 0.42 at edges → 1.0 at centre
      mesh.scale.set(scale, scale, scale);
      lmesh.scale.set(scale, scale, scale);

      // Z depth: push back slots away from centre
      const z = -dist * 28;

      // Vertical curvature: simulate the drum arc
      // y position on screen follows cosine curve
      const angle  = (y / STEP) * (Math.PI / (VISIBLE * 0.8));
      const arcY   = Math.sin(angle) * STEP * (VISIBLE / 2) * 0.55;
      const finalY = arcY;

      mesh.position.set(0, finalY, z);
      lmesh.position.set(0, finalY, z + SLOT_D * 0.5 * scale + 2);

      // Rotation: tilt slots to follow drum curvature
      const tilt = -angle * 0.35;
      mesh.rotation.x  = tilt;
      lmesh.rotation.x = tilt;

      // Opacity: fade slots toward edges
      mesh.material.opacity    = 0.3 + 0.7 * t;
      mesh.material.transparent = true;
      lmesh.material.opacity   = t;

      // Emissive boost for centre slot
      const emissiveBoost = t * t * 0.4;
      mesh.material.emissiveIntensity = emissiveBoost;
    }
  }

  /* ── Determine which theme index is at centre ────── */
  function getCentreIndex(off) {
    const n = themes.length;
    const total = n * STEP;
    const normOff = ((off % total) + total) % total;
    let best = 0, bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      let y = i * STEP - normOff;
      y = ((y + total * 100) % total);
      if (y > total / 2) y -= total;
      const dist = Math.abs(y);
      if (dist < bestDist) { bestDist = dist; best = i; }
    }
    return best;
  }

  /* ── Render loop ─────────────────────────────────── */
  function tick() {
    animId = requestAnimationFrame(tick);

    if (spinning) {
      offset += velocity;
      velocity *= 0.975;  // friction

      // Snap when slow enough
      if (Math.abs(velocity) < 0.5) {
        spinning  = false;
        velocity  = 0;
        // Snap to nearest slot
        const n       = themes.length;
        const total   = n * STEP;
        const normOff = ((offset % total) + total) % total;
        let bestI = 0, bestDist = Infinity;
        for (let i = 0; i < n; i++) {
          let d = ((i * STEP - normOff + total * 100) % total);
          if (d > total / 2) d -= total;
          if (Math.abs(d) < bestDist) { bestDist = Math.abs(d); bestI = i; }
        }
        // Animate snap
        targetOffset = offset - (themes[bestI] ? getCentreOffset(bestI, offset) : 0);
        centerIdx    = bestI;
        snapToTarget(bestI);
      }
    }

    layoutSlots(offset);

    // Update center label
    const ci = getCentreIndex(offset);
    const lbl = document.getElementById('carousel-center-label');
    if (lbl && themes[ci] !== undefined) {
      lbl.textContent = themes[ci];
      lbl.classList.add('visible');
    }

    renderer.render(scene, camera);
  }

  function getCentreOffset(idx, currentOffset) {
    const n = themes.length;
    const total = n * STEP;
    const normOff = ((currentOffset % total) + total) % total;
    let y = idx * STEP - normOff;
    y = ((y + total * 100) % total);
    if (y > total / 2) y -= total;
    return y; // amount to subtract from offset to centre idx
  }

  function snapToTarget(idx) {
    const snapV = getCentreOffset(idx, offset);
    const targetOff = offset - snapV;

    // Ease to target
    (function ease() {
      const diff = targetOff - offset;
      if (Math.abs(diff) < 0.2) {
        offset = targetOff;
        layoutSlots(offset);
        renderer.render(scene, camera);
        // Trigger done callback
        if (onDone) onDone(themes[idx], idx);
        return;
      }
      offset += diff * 0.14;
      layoutSlots(offset);
      renderer.render(scene, camera);
      requestAnimationFrame(ease);
    })();
  }

  /* ── Public API ──────────────────────────────────── */
  function init(mountEl) {
    if (mounted) return;
    mounted = true;

    // Renderer
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type    = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x000000, 0);
    mountEl.appendChild(renderer.domElement);
    resize(mountEl);

    // Scene
    scene = new THREE.Scene();

    // Camera — orthographic feel with slight perspective
    const W = mountEl.clientWidth, H = mountEl.clientHeight;
    camera = new THREE.PerspectiveCamera(38, W / H, 1, 3000);
    camera.position.set(0, 0, 820);

    // Lights
    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambient);

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(200, 400, 600);
    key.castShadow = true;
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xa78bfa, 0.5);
    fill.position.set(-300, -200, 300);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.35);
    rim.position.set(0, -500, -200);
    scene.add(rim);

    // Resize observer
    const ro = new ResizeObserver(() => resize(mountEl));
    ro.observe(mountEl);

    tick();
  }

  function resize(mountEl) {
    if (!renderer) return;
    const W = mountEl.clientWidth, H = mountEl.clientHeight;
    renderer.setSize(W, H);
    if (camera) {
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
    }
  }

  function setThemes(themeList) {
    themes = themeList;
    offset  = 0;
    velocity = 0;
    spinning = false;
    if (scene) buildScene(themeList);
  }

  function spin(callback) {
    if (spinning || themes.length === 0) return;
    onDone   = callback;
    spinning = true;
    // Random spin: 8-14 full rotations
    const total  = themes.length * STEP;
    const turns  = 8 + Math.random() * 6;
    velocity     = (total * turns) / (260); // will decay via friction over ~260 frames
  }

  function destroy() {
    cancelAnimationFrame(animId);
    if (renderer) {
      renderer.dispose();
      renderer.domElement.remove();
    }
    slots  = [];
    labels = [];
    themes = [];
    mounted = false;
  }

  return { init, setThemes, spin, destroy };
})();
