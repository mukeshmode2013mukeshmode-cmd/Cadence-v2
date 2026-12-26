import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, AudioWaveform, Pause, Play, Sparkles } from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

interface VoiceAgentsComingSoonProps {
  ariaLabel?: string;
  eyebrow?: string;
  title?: string;
  description?: string;
  secondaryLabel?: string;
  onBackToStudio: () => void;
  onSecondaryAction?: () => void;
  onOpenVoiceMatch?: () => void;
}

type MotionMode = 'calm' | 'dynamic' | 'conversing';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _colorA = new THREE.Color('#22d3ee'); // cyan-400
const _colorB = new THREE.Color('#6366f1'); // indigo-500
const _colorC = new THREE.Color('#a855f7'); // purple-500

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createRadialGlowTexture(
  innerColor: string,
  midColor: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.5
    );
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.45, midColor);
    grad.addColorStop(1, 'rgba(6, 9, 19, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

export function VoiceAgentsComingSoon({
  ariaLabel = 'Voice Agents coming soon',
  eyebrow = 'Voice Agents',
  title = 'Coming Soon',
  description = 'Real-time conversational voice agents with natural turn-taking, live emotion control, and your matched studio voices.',
  secondaryLabel = 'Generate Music',
  onBackToStudio,
  onSecondaryAction,
  onOpenVoiceMatch,
}: VoiceAgentsComingSoonProps) {
  const handleSecondary = onSecondaryAction ?? onOpenVoiceMatch;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [motionMode, setMotionMode] = useState<MotionMode>('dynamic');
  const [paused, setPaused] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const motionModeRef = useRef<MotionMode>(motionMode);
  const pausedRef = useRef(paused);

  useEffect(() => {
    motionModeRef.current = motionMode;
  }, [motionMode]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x060913, 1);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#060913');
    scene.fog = new THREE.FogExp2('#060913', 0.048);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 90);

    const updateCameraFraming = (w: number, h: number) => {
      const aspect = Math.max(0.35, w / Math.max(1, h));
      camera.aspect = aspect;
      if (aspect < 0.85) {
        // Portrait mobile: pull back so the full orbital ring halo fits cleanly with breathing room
        camera.position.set(0, 1.35, (10.6 / aspect) * 0.68);
        camera.lookAt(0, 0.05, 0);
      } else if (aspect < 1.2) {
        camera.position.set(0, 1.35, 12.2);
        camera.lookAt(0, 0.15, 0);
      } else {
        camera.position.set(0, 1.4, 10.8);
        camera.lookAt(0, 0.1, 0);
      }
      camera.updateProjectionMatrix();
    };

    updateCameraFraming(width, height);

    // Studio environment map for crisp metallic and glass reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Balanced warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight('#a5b4fc', '#0f172a', 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#67e8f9', 2.4);
    keyLight.position.set(5.5, 6.5, 6.0);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 22;
      keyLight.shadow.camera.left = -5;
      keyLight.shadow.camera.right = 5;
      keyLight.shadow.camera.top = 5;
      keyLight.shadow.camera.bottom = -5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#c084fc', 2.1);
    rimLight.position.set(-5.8, 2.2, -5.2);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight('#38bdf8', 6.5, 11, 2);
    coreLight.position.set(0, 0.35, 0);
    scene.add(coreLight);

    const warmAccent = new THREE.PointLight('#818cf8', 3.4, 12, 2);
    warmAccent.position.set(3.2, -1.6, 3.0);
    scene.add(warmAccent);

    // Master sculpture group lifted slightly so bottom typography never overlaps the rings
    const heroGroup = new THREE.Group();
    heroGroup.position.set(0, 0.92, 0);
    scene.add(heroGroup);

    // 1. Living harmonic inner core (smooth high-subdivision organic wave mesh)
    const coreGeo = new THREE.IcosahedronGeometry(1.06, 4);
    const coreBasePos = new Float32Array(coreGeo.attributes.position.array);
    const coreVertexCount = coreGeo.attributes.position.count;
    const coreColors = new Float32Array(coreVertexCount * 3);
    for (let i = 0; i < coreVertexCount; i++) {
      const bx = coreBasePos[i * 3];
      const by = coreBasePos[i * 3 + 1];
      const t = THREE.MathUtils.clamp((by * 0.72 + bx * 0.42 + 1.05) / 2.1, 0, 1);
      if (t < 0.5) {
        _color.lerpColors(_colorC, _colorB, t * 2);
      } else {
        _color.lerpColors(_colorB, _colorA, (t - 0.5) * 2);
      }
      coreColors[i * 3] = _color.r;
      coreColors[i * 3 + 1] = _color.g;
      coreColors[i * 3 + 2] = _color.b;
    }
    coreGeo.setAttribute('color', new THREE.BufferAttribute(coreColors, 3));
    const coreMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.82,
      emissive: new THREE.Color('#312e81'),
      emissiveIntensity: 0.52,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    heroGroup.add(coreMesh);

    // 2. Crisp wireframe geodesic overlay wrapping the harmonic core
    const wireGeo = new THREE.IcosahedronGeometry(1.24, 2);
    const wireMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      wireframe: true,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const wireMesh = new THREE.Mesh(wireGeo, wireMat);
    heroGroup.add(wireMesh);

    // 3. Outer optical resonance glass shell
    const glassGeo = new THREE.SphereGeometry(1.46, 48, 36);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#93c5fd',
      roughness: 0.06,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.48,
      thickness: 0.8,
      transmission: isSoftwareGl ? 0 : 0.65,
      transparent: true,
      opacity: isSoftwareGl ? 0.09 : 0.85,
      depthWrite: false,
    });
    const glassShell = new THREE.Mesh(glassGeo, glassMat);
    glassShell.renderOrder = 3;
    heroGroup.add(glassShell);

    // 4. Three counter-rotating gyroscopic metallic & luminous orbital rings + satellites
    const ringConfigs = [
      { radius: 2.02, tube: 0.042, color: '#94a3b8', emissive: '#0891b2', emissiveInt: 0.45, metal: 0.94, rough: 0.18, tiltX: 0.55, tiltZ: 0.25 },
      { radius: 2.38, tube: 0.032, color: '#6366f1', emissive: '#4f46e5', emissiveInt: 0.85, metal: 0.78, rough: 0.28, tiltX: -0.68, tiltZ: 0.42 },
      { radius: 2.74, tube: 0.026, color: '#22d3ee', emissive: '#06b6d4', emissiveInt: 1.05, metal: 0.62, rough: 0.34, tiltX: 1.18, tiltZ: -0.35 },
    ];
    const ringPivots: THREE.Group[] = [];
    const ringGeos: THREE.BufferGeometry[] = [];
    const ringMats: THREE.Material[] = [];

    const satGeo = new THREE.SphereGeometry(0.088, 16, 16);
    ringGeos.push(satGeo);

    ringConfigs.forEach((cfg, idx) => {
      const pivot = new THREE.Group();
      pivot.rotation.set(cfg.tiltX, idx * 0.7, cfg.tiltZ);

      const torusGeo = new THREE.TorusGeometry(cfg.radius, cfg.tube, 20, 120);
      const torusMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        emissive: cfg.emissive,
        emissiveIntensity: cfg.emissiveInt,
        metalness: cfg.metal,
        roughness: cfg.rough,
      });
      const ringMesh = new THREE.Mesh(torusGeo, torusMat);
      pivot.add(ringMesh);
      ringGeos.push(torusGeo);
      ringMats.push(torusMat);

      // Attach two luminous orbiting node satellites per ring
      for (let s = 0; s < 2; s++) {
        const satMat = new THREE.MeshStandardMaterial({
          color: '#f8fafc',
          emissive: s === 0 ? '#22d3ee' : '#c084fc',
          emissiveIntensity: 1.6,
          metalness: 0.2,
          roughness: 0.15,
        });
        const angle = s * Math.PI + idx * 0.55;
        const sat = new THREE.Mesh(satGeo, satMat);
        sat.position.set(Math.cos(angle) * cfg.radius, Math.sin(angle) * cfg.radius, 0);
        pivot.add(sat);
        ringMats.push(satMat);
      }

      heroGroup.add(pivot);
      ringPivots.push(pivot);
    });

    // 5. 64-bar 3D instanced circular harmonic equalizer halo
    const BAR_COUNT = 64;
    const barGeo = new THREE.BoxGeometry(0.048, 1.0, 0.048);
    const barMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.22,
      metalness: 0.35,
      emissive: new THREE.Color('#0ea5e9'),
      emissiveIntensity: 0.28,
    });
    const eqBars = new THREE.InstancedMesh(barGeo, barMat, BAR_COUNT);
    eqBars.frustumCulled = false;

    for (let i = 0; i < BAR_COUNT; i++) {
      const t = i / BAR_COUNT;
      const wave = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
      if (wave < 0.5) {
        _color.lerpColors(_colorA, _colorB, wave * 2);
      } else {
        _color.lerpColors(_colorB, _colorC, (wave - 0.5) * 2);
      }
      eqBars.setColorAt(i, _color);
    }
    if (eqBars.instanceColor) eqBars.instanceColor.needsUpdate = true;
    heroGroup.add(eqBars);

    // 6. Subtle floating acoustic stardust particles (InstancedMesh spheres)
    const PARTICLE_COUNT = 140;
    const particleGeo = new THREE.SphereGeometry(0.02, 8, 8);
    const particleMat = new THREE.MeshBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0.58,
    });
    const particles = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_COUNT);
    particles.frustumCulled = false;

    const pRadius = new Float32Array(PARTICLE_COUNT);
    const pAngle = new Float32Array(PARTICLE_COUNT);
    const pHeight = new Float32Array(PARTICLE_COUNT);
    const pSpeed = new Float32Array(PARTICLE_COUNT);
    const pScale = new Float32Array(PARTICLE_COUNT);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const seed = (i * 0.61803398875) % 1;
      pRadius[i] = 3.1 + ((i * 73) % 100) * 0.032;
      pAngle[i] = (i / PARTICLE_COUNT) * Math.PI * 2 + seed * 3.1;
      pHeight[i] = (Math.sin(i * 1.91) * 2.4);
      pSpeed[i] = 0.08 + ((i * 37) % 100) * 0.0018;
      pScale[i] = 0.55 + ((i * 29) % 100) * 0.009;
      if (i % 3 === 0) _color.copy(_colorA);
      else if (i % 3 === 1) _color.copy(_colorB);
      else _color.copy(_colorC);
      particles.setColorAt(i, _color);
    }
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    heroGroup.add(particles);

    // 7. Grounded acoustic stage ring + soft radial glow contact shadow
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const glowTex = createRadialGlowTexture(
      'rgba(56, 189, 248, 0.34)',
      'rgba(99, 102, 241, 0.14)',
      maxAniso
    );
    const floorGlowGeo = new THREE.PlaneGeometry(9.6, 9.6);
    const floorGlowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const floorGlow = new THREE.Mesh(floorGlowGeo, floorGlowMat);
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.y = -2.35;
    scene.add(floorGlow);

    const baseRingGeo = new THREE.RingGeometry(2.8, 2.86, 96);
    const baseRingMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = -2.33;
    scene.add(baseRing);

    const pulseRingGeo = new THREE.RingGeometry(2.0, 2.045, 96);
    const pulseRingMat = new THREE.MeshBasicMaterial({
      color: '#a855f7',
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pulseRing = new THREE.Mesh(pulseRingGeo, pulseRingMat);
    pulseRing.rotation.x = -Math.PI / 2;
    pulseRing.position.y = -2.31;
    scene.add(pulseRing);

    // Pre-warm shaders on GPU devices
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Pointer parallax targets (smoothly damped)
    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      pointerX = 0;
      pointerY = 0;
    };
    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });

    // Responsive sizing
    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(1, container.clientWidth);
      const nextH = Math.max(1, container.clientHeight);
      updateCameraFraming(nextW, nextH);
      renderer.setSize(nextW, nextH, false);
    });
    resizeObserver.observe(container);

    // Animation loop with software WebGL fenceSync pacing
    let disposed = false;
    let rafId = 0;
    let timeoutId = 0;
    let lastMs = performance.now();
    let elapsed = 0;
    const corePosAttr = coreGeo.attributes.position as THREE.BufferAttribute;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        timeoutId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 80);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.18, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;

      const mode = motionModeRef.current;
      const isPaused = pausedRef.current;
      const speedMult = mode === 'calm' ? 0.55 : mode === 'conversing' ? 1.45 : 1.0;
      const waveAmp = mode === 'calm' ? 0.055 : mode === 'conversing' ? 0.165 : 0.105;

      if (!isPaused) {
        elapsed += dt * speedMult;
      }

      // 1. Living harmonic vertex breathing on core
      const speechBurst =
        mode === 'conversing'
          ? 0.65 + 0.55 * Math.pow(Math.abs(Math.sin(elapsed * 2.4)), 1.6)
          : 1.0;
      for (let i = 0; i < coreVertexCount; i++) {
        const bx = coreBasePos[i * 3];
        const by = coreBasePos[i * 3 + 1];
        const bz = coreBasePos[i * 3 + 2];
        const ripple =
          Math.sin(bx * 3.1 + elapsed * 2.2) *
          Math.cos(by * 2.9 - elapsed * 1.9) *
          Math.sin(bz * 2.7 + elapsed * 1.5);
        const factor = 1 + ripple * waveAmp * speechBurst;
        corePosAttr.setXYZ(i, bx * factor, by * factor, bz * factor);
      }
      corePosAttr.needsUpdate = true;
      coreGeo.computeVertexNormals();

      coreMesh.rotation.y = elapsed * 0.34;
      coreMesh.rotation.x = Math.sin(elapsed * 0.42) * 0.18;
      wireMesh.rotation.y = -elapsed * 0.22;
      wireMesh.rotation.z = elapsed * 0.14;
      wireMat.opacity = 0.2 + 0.1 * Math.sin(elapsed * 2.2);

      // 2. Gentle vertical levitation + pointer-damped tilt
      heroGroup.position.y = 0.92 + Math.sin(elapsed * 1.15) * 0.12;
      heroGroup.rotation.y = THREE.MathUtils.damp(
        heroGroup.rotation.y,
        pointerX * 0.36,
        3.2,
        dt
      );
      heroGroup.rotation.x = THREE.MathUtils.damp(
        heroGroup.rotation.x,
        pointerY * 0.18,
        3.2,
        dt
      );

      // 3. Counter-rotating orbital rings
      ringPivots[0].rotation.z += dt * 0.42 * speedMult * (isPaused ? 0 : 1);
      ringPivots[0].rotation.y += dt * 0.18 * speedMult * (isPaused ? 0 : 1);
      ringPivots[1].rotation.z -= dt * 0.56 * speedMult * (isPaused ? 0 : 1);
      ringPivots[1].rotation.x += dt * 0.12 * speedMult * (isPaused ? 0 : 1);
      ringPivots[2].rotation.y -= dt * 0.38 * speedMult * (isPaused ? 0 : 1);
      ringPivots[2].rotation.z += dt * 0.26 * speedMult * (isPaused ? 0 : 1);

      // 4. 3D circular equalizer bars dancing in traveling harmonic wave
      const eqRadius = 3.28;
      for (let i = 0; i < BAR_COUNT; i++) {
        const angle = (i / BAR_COUNT) * Math.PI * 2 + elapsed * 0.22;
        const w1 = Math.sin(angle * 3 - elapsed * 3.1);
        const w2 = Math.cos(angle * 5 + elapsed * 2.1);
        const barH = (0.28 + Math.abs(w1 * 0.65 + w2 * 0.35) * 1.15 * speechBurst);
        const x = Math.cos(angle) * eqRadius;
        const z = Math.sin(angle) * eqRadius;
        _dummy.position.set(x, -0.35 + Math.sin(angle * 2 + elapsed * 1.4) * 0.16, z);
        _dummy.rotation.set(0, -angle, 0);
        _dummy.scale.set(1, barH, 1);
        _dummy.updateMatrix();
        eqBars.setMatrixAt(i, _dummy.matrix);
      }
      eqBars.instanceMatrix.needsUpdate = true;

      // 5. Orbiting acoustic particles
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const ang = pAngle[i] + elapsed * pSpeed[i] * 2.4;
        const rad = pRadius[i] + Math.sin(elapsed * 0.9 + i) * 0.14;
        const py = pHeight[i] + Math.cos(elapsed * 0.75 + i * 0.3) * 0.24;
        _dummy.position.set(Math.cos(ang) * rad, py, Math.sin(ang) * rad);
        const s = pScale[i] * (0.75 + 0.35 * Math.sin(elapsed * 2.5 + i));
        _dummy.scale.set(s, s, s);
        _dummy.rotation.set(0, 0, 0);
        _dummy.updateMatrix();
        particles.setMatrixAt(i, _dummy.matrix);
      }
      particles.instanceMatrix.needsUpdate = true;

      // 6. Expanding harmonic wave ring across the studio floor
      const pulsePhase = (elapsed * 0.55) % 1;
      const pulseScale = 0.75 + pulsePhase * 1.65;
      pulseRing.scale.set(pulseScale, pulseScale, 1);
      pulseRingMat.opacity = (1 - pulsePhase) * 0.45;
      coreLight.intensity = 5.8 + 1.9 * Math.sin(elapsed * 2.8) * speechBurst;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      resizeObserver.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);

      coreGeo.dispose();
      coreMat.dispose();
      wireGeo.dispose();
      wireMat.dispose();
      glassGeo.dispose();
      glassMat.dispose();
      ringGeos.forEach((g) => g.dispose());
      ringMats.forEach((m) => m.dispose());
      barGeo.dispose();
      barMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      glowTex.dispose();
      floorGlowGeo.dispose();
      floorGlowMat.dispose();
      baseRingGeo.dispose();
      baseRingMat.dispose();
      pulseRingGeo.dispose();
      pulseRingMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <section
      aria-label={ariaLabel}
      className="relative flex flex-1 min-h-[540px] lg:min-h-0 w-full flex-col overflow-hidden bg-[#060913] text-white"
    >
      {/* Dedicated WebGL canvas container (isolated outside React HUD overlays) */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
      />

      {/* Graceful fallback if WebGL is disabled in browser */}
      {webglUnavailable && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_center,rgba(56,189,248,0.22),rgba(99,102,241,0.12)_35%,rgba(6,9,19,1)_72%)]"
        >
          <div className="h-52 w-52 rounded-full border border-cyan-400/40 shadow-[0_0_90px_rgba(56,189,248,0.35)] animate-spin [animation-duration:12s]" />
        </div>
      )}

      {/* Subtle readability gradient at top and bottom (no backdrop-filter over WebGL) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-[#060913]/90 via-[#060913]/40 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-60 bg-gradient-to-t from-[#060913] via-[#060913]/72 to-transparent"
      />

      {/* Top minimal eyebrow label */}
      <div className="pointer-events-none relative z-10 flex items-center justify-between px-5 pt-5 lg:px-8 lg:pt-6">
        <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.2em] text-cyan-300/90">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{eyebrow}</span>
        </div>
        <span className="text-[11px] font-medium tracking-[0.14em] uppercase text-slate-400">
          In Development
        </span>
      </div>

      {/* Clear center viewport so the 3D orbital core is 100% unobstructed */}
      <div className="pointer-events-none flex-1" />

      {/* Bottom headline & compact horizontal control bar (solid/rgba surface, no backdrop-filter) */}
      <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-col items-center px-5 pb-6 text-center lg:pb-8">
        <h2 className="text-[34px] font-semibold leading-[1.06] tracking-[-0.03em] text-white sm:text-[42px]">
          {title}
        </h2>
        <p className="mt-2 max-w-md text-[14px] leading-relaxed text-slate-300 sm:text-[15px]">
          {description}
        </p>

        {/* Unified compact bottom dock */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/12 bg-[#0b1020]/92 p-2 shadow-[0_18px_48px_rgba(0,0,0,0.45)]">
          <button
            type="button"
            onClick={onBackToStudio}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-medium text-[#0A0A0A] transition-colors hover:bg-slate-200 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Studio
          </button>

          {handleSecondary && (
            <button
              type="button"
              onClick={handleSecondary}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-white/15 cursor-pointer"
            >
              <AudioWaveform className="h-3.5 w-3.5 text-cyan-300" />
              {secondaryLabel}
            </button>
          )}

          <div className="mx-0.5 hidden h-5 w-px bg-white/12 sm:block" aria-hidden="true" />

          <div
            role="group"
            aria-label="3D animation style"
            className="inline-flex items-center rounded-xl border border-white/10 bg-black/35 p-0.5"
          >
            {(
              [
                ['calm', 'Calm'],
                ['dynamic', 'Dynamic'],
                ['conversing', 'Speaking'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMotionMode(id)}
                className={`h-8 rounded-lg px-2.5 text-[12px] font-medium transition-colors cursor-pointer ${
                  motionMode === id
                    ? 'bg-indigo-500/85 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            aria-label={paused ? 'Play 3D animation' : 'Pause 3D animation'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-slate-200 transition-colors hover:bg-white/16 hover:text-white cursor-pointer"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </section>
  );
}
