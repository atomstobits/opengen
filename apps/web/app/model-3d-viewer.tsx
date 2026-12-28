'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type * as THREE from 'three';
import { buildMediaDownloadUrl } from './audio-waveform-player';
import { Icon } from './ui';
import styles from './model-3d-viewer.module.css';

export interface Model3dStats {
  triangles: number;
  vertices: number;
  materials: number;
  byteLength: number;
}

export interface Model3dViewerProps {
  /** Verified OpenGen private media capability URL (or same-origin `.glb` URL). */
  src: string;
  /** Optional static `.webp`/image poster shown when WebGL is unavailable or preview errors. */
  poster?: string;
  /** True for public curated showcase previews; omits private workspace capture-suppression markers. */
  publicPreview?: boolean;
  title?: string;
  downloadName?: string;
  byteLength?: number;
  variant?: 'default' | 'compact' | 'expanded';
  /** Show inline `.glb` download control. Set `false` when an outer action bar owns Download. */
  showDownload?: boolean;
  downloading?: boolean;
  onDownload?: () => void;
  /** Injectable probe for deterministic testing of WebGL-unavailable fallback paths. */
  webglAvailable?: boolean;
}

export function isWebGlAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

export function isAllowedGlbSourceUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (
    rawUrl.startsWith('/media/') ||
    rawUrl.startsWith('/playground-examples/') ||
    rawUrl.startsWith('/curated-examples/')
  ) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function formatGlbByteSize(byteLength: number | undefined): string | null {
  if (typeof byteLength !== 'number' || !Number.isFinite(byteLength) || byteLength <= 0) {
    return null;
  }
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`;
}

export const CANVAS_TAP_MAX_TRAVEL_PX = 6;

/**
 * Distinguishes an intentional primary tap/click on the 3D canvas from an orbit drag so single
 * clicks provide immediate turntable feedback instead of feeling inert.
 */
export function isCanvasTapGesture(deltaX: number, deltaY: number, button = 0): boolean {
  if (button !== 0 || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return false;
  return Math.hypot(deltaX, deltaY) <= CANVAS_TAP_MAX_TRAVEL_PX;
}

export function model3dHintText(autoRotate: boolean): string {
  return autoRotate
    ? 'Spinning · Click to pause · Drag to orbit · Scroll to zoom'
    : 'Drag to orbit · Click to spin · Scroll to zoom · R reset · W wireframe';
}

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'lightMap',
  'displacementMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'specularIntensityMap',
  'specularColorMap',
  'transmissionMap',
  'thicknessMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
] as const;

export function disposeThreeObjectTree(root: THREE.Object3D): void {
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const rawMaterial = mesh.material;
    const materials = Array.isArray(rawMaterial) ? rawMaterial : rawMaterial ? [rawMaterial] : [];
    for (const material of materials) {
      if (!material || disposedMaterials.has(material)) continue;
      disposedMaterials.add(material);
      const record = material as unknown as Record<string, unknown>;
      for (const slot of TEXTURE_SLOTS) {
        const candidate = record[slot];
        if (
          candidate &&
          typeof candidate === 'object' &&
          'dispose' in candidate &&
          typeof (candidate as THREE.Texture).dispose === 'function' &&
          !disposedTextures.has(candidate as THREE.Texture)
        ) {
          disposedTextures.add(candidate as THREE.Texture);
          (candidate as THREE.Texture).dispose();
        }
      }
      if (typeof material.dispose === 'function') {
        material.dispose();
      }
    }
  });
}

export function Model3dFallbackCard({
  src,
  poster,
  publicPreview = false,
  title = '3D model (.glb)',
  downloadName = 'model.glb',
  byteLength,
  reason,
  showDownload = true,
  downloading = false,
  onDownload,
}: {
  src: string;
  poster?: string;
  publicPreview?: boolean;
  title?: string;
  downloadName?: string;
  byteLength?: number;
  reason: string;
  showDownload?: boolean;
  downloading?: boolean;
  onDownload?: () => void;
}) {
  const attachmentHref = buildMediaDownloadUrl(src);
  const sizeLabel = formatGlbByteSize(byteLength);
  const privacyClasses = publicPreview ? '' : ' og-private-content ph-no-capture';
  const downloadPrivacyClass = publicPreview ? '' : ' ph-no-capture';
  return (
    <div
      className={`${styles.fallbackCard}${privacyClasses}`}
      data-og-private={publicPreview ? undefined : 'true'}
      data-testid="model-3d-fallback"
      role="region"
      aria-label={title}
    >
      {poster && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={poster}
          alt={title}
          className={styles.fallbackPoster}
          loading="lazy"
          decoding="async"
        />
      )}
      <span className={styles.badge}>
        <Icon name="box" size={14} />
        glTF 2.0 Binary · .glb
      </span>
      <h4>{title}</h4>
      <p>{reason}</p>
      <div className={styles.fallbackMeta}>
        <span>Format: model/gltf-binary</span>
        {sizeLabel && <span>Size: {sizeLabel}</span>}
      </div>
      {showDownload && (
        <div className={styles.controls}>
          {onDownload ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
              disabled={downloading}
              aria-busy={downloading || undefined}
              onClick={onDownload}
            >
              {downloading ? 'Downloading…' : 'Download .glb'}
            </button>
          ) : attachmentHref ? (
            <a
              className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
              href={attachmentHref}
              download={downloadName}
              rel="noreferrer"
            >
              Download .glb
            </a>
          ) : isAllowedGlbSourceUrl(src) ? (
            <a
              className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
              href={src}
              download={downloadName}
              target="_blank"
              rel="noreferrer"
            >
              Download .glb
            </a>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function Model3dViewer({
  src,
  poster,
  publicPreview = false,
  title = '3D model preview',
  downloadName = 'model.glb',
  byteLength,
  variant = 'default',
  showDownload = true,
  downloading = false,
  onDownload,
  webglAvailable,
}: Model3dViewerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const loadedRootRef = useRef<THREE.Object3D | null>(null);
  const resetCameraRef = useRef<(() => void) | null>(null);
  const autoRotateRef = useRef<boolean>(false);
  const wireframeRef = useRef<boolean>(false);
  const controlsRef = useRef<{ autoRotate: boolean; update: () => void } | null>(null);
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    pointerId: number;
    button: number;
    dragged: boolean;
  } | null>(null);
  const lastPointerWasDragRef = useRef<boolean>(false);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'no-webgl'>(() => {
    if (webglAvailable === false) return 'no-webgl';
    if (typeof window === 'undefined') return 'no-webgl';
    return (webglAvailable ?? isWebGlAvailable()) ? 'loading' : 'no-webgl';
  });
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [stats, setStats] = useState<Model3dStats | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [orbitInteractionCount, setOrbitInteractionCount] = useState(0);

  const applyWireframe = useCallback((enabled: boolean) => {
    const root = loadedRootRef.current;
    if (!root) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (material && 'wireframe' in material) {
          (material as THREE.MeshStandardMaterial).wireframe = enabled;
        }
      }
    });
  }, []);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  useEffect(() => {
    wireframeRef.current = wireframe;
    applyWireframe(wireframe);
  }, [wireframe, applyWireframe]);

  useEffect(() => {
    if (webglAvailable === false || !isWebGlAvailable()) {
      setStatus('no-webgl');
      return;
    }
    if (!isAllowedGlbSourceUrl(src)) {
      setErrorMessage('This 3D output URL is outside OpenGen’s verified media boundary.');
      setStatus('error');
      return;
    }

    const host = hostRef.current;
    if (!host) return;

    const controller = new AbortController();
    let disposed = false;
    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: {
      enableDamping: boolean;
      dampingFactor: number;
      autoRotate: boolean;
      autoRotateSpeed: number;
      minDistance: number;
      maxDistance: number;
      target: THREE.Vector3;
      update: () => void;
      dispose: () => void;
    } | null = null;
    let pmremGenerator: THREE.PMREMGenerator | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let scene: THREE.Scene | null = null;
    let onContextLost: ((event: Event) => void) | null = null;

    setStatus('loading');
    setErrorMessage('');
    setStats(null);

    async function boot() {
      try {
        const [threeMod, loaderMod, controlsMod, envMod] = await Promise.all([
          import('three'),
          import('three/examples/jsm/loaders/GLTFLoader.js'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('three/examples/jsm/environments/RoomEnvironment.js'),
        ]);
        if (disposed || !host) return;

        const width = Math.max(host.clientWidth, 320);
        const height = Math.max(host.clientHeight, 240);

        scene = new threeMod.Scene();
        const camera = new threeMod.PerspectiveCamera(42, width / height, 0.01, 2000);
        camera.position.set(0, 1.2, 3);

        try {
          renderer = new threeMod.WebGLRenderer({
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
          });
        } catch {
          if (!disposed) setStatus('no-webgl');
          return;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        renderer.outputColorSpace = threeMod.SRGBColorSpace;
        renderer.toneMapping = threeMod.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;

        host.replaceChildren(renderer.domElement);

        onContextLost = (event: Event) => {
          event.preventDefault();
          if (!disposed) {
            setErrorMessage('WebGL rendering context was lost. Download the .glb file directly.');
            setStatus('error');
          }
        };
        renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

        pmremGenerator = new threeMod.PMREMGenerator(renderer);
        const roomEnv = new envMod.RoomEnvironment();
        envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
        scene.environment = envTarget.texture;
        roomEnv.dispose();

        const hemi = new threeMod.HemisphereLight(0xf6f3ec, 0x0c271e, 0.7);
        const key = new threeMod.DirectionalLight(0xffffff, 1.15);
        key.position.set(4, 7, 5);
        const rim = new threeMod.DirectionalLight(0x8ee5ea, 0.45);
        rim.position.set(-5, 3, -4);
        scene.add(hemi, key, rim);

        const orbit = new controlsMod.OrbitControls(camera, renderer.domElement);
        orbit.enableDamping = true;
        orbit.dampingFactor = 0.08;
        orbit.autoRotate = autoRotateRef.current;
        orbit.autoRotateSpeed = 1.6;
        controls = orbit;
        controlsRef.current = orbit;

        const response = await fetch(src, {
          signal: controller.signal,
          credentials: 'same-origin',
        });
        if (!response.ok) {
          throw new Error(`Could not fetch 3D model (${response.status}).`);
        }
        const arrayBuffer = await response.arrayBuffer();
        if (disposed) return;

        const gltfLoader = new loaderMod.GLTFLoader();
        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          gltfLoader.parse(arrayBuffer, '', resolve, reject);
        });
        if (disposed || !scene || !renderer) return;

        const root = gltf.scene;
        // Center and auto-frame model cleanly inside camera frustum.
        const box = new threeMod.Box3().setFromObject(root);
        const size = new threeMod.Vector3();
        const center = new threeMod.Vector3();
        box.getSize(size);
        box.getCenter(center);

        root.position.sub(center);
        scene.add(root);
        loadedRootRef.current = root;

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const fovRad = (camera.fov * Math.PI) / 180;
        const fitDist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.65;
        const initialCamPos = new threeMod.Vector3(fitDist * 0.55, fitDist * 0.35, fitDist * 0.95);

        const frameCamera = () => {
          camera.position.copy(initialCamPos);
          camera.near = Math.max(maxDim / 1000, 0.001);
          camera.far = Math.max(maxDim * 100, 100);
          camera.updateProjectionMatrix();
          orbit.target.set(0, 0, 0);
          orbit.minDistance = maxDim * 0.35;
          orbit.maxDistance = maxDim * 12;
          orbit.update();
        };
        frameCamera();
        resetCameraRef.current = frameCamera;

        // Collect mesh/point-cloud stats and apply wireframe state if already toggled.
        let triangles = 0;
        let vertices = 0;
        let hasMesh = false;
        let hasAnyTexture = false;
        const materials = new Set<THREE.Material>();
        root.traverse((obj) => {
          const points = obj as THREE.Points;
          if (points.isPoints && points.geometry) {
            const pos = points.geometry.getAttribute('position');
            if (pos) vertices += pos.count;
            const mats = Array.isArray(points.material) ? points.material : [points.material];
            for (const mat of mats) {
              if (!mat) continue;
              materials.add(mat);
              const ptsMat = mat as THREE.PointsMaterial;
              if ('size' in ptsMat) {
                ptsMat.size = Math.max(maxDim * 0.012, 0.004);
                ptsMat.sizeAttenuation = true;
              }
            }
            return;
          }
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry) return;
          hasMesh = true;
          const pos = mesh.geometry.getAttribute('position');
          if (pos) vertices += pos.count;
          if (mesh.geometry.index) {
            triangles += Math.floor(mesh.geometry.index.count / 3);
          } else if (pos) {
            triangles += Math.floor(pos.count / 3);
          }
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if (mat) {
              materials.add(mat);
              const stdMat = mat as THREE.MeshStandardMaterial;
              if (stdMat.map || stdMat.normalMap || stdMat.roughnessMap || stdMat.metalnessMap) {
                hasAnyTexture = true;
              }
              if (wireframeRef.current && 'wireframe' in mat) {
                stdMat.wireframe = true;
              }
            }
          }
        });
        if (hasMesh && !hasAnyTexture && 'environmentIntensity' in scene) {
          // Untextured clay geometry washes out under full RoomEnvironment fill; soften ambient IBL so bevels read clearly.
          scene.environmentIntensity = 0.35;
        }

        setStats({
          triangles,
          vertices,
          materials: materials.size,
          byteLength: arrayBuffer.byteLength,
        });
        setStatus('ready');

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver((entries) => {
            if (disposed || !renderer) return;
            const entry = entries[0];
            if (!entry) return;
            const nextW = Math.max(Math.round(entry.contentRect.width), 1);
            const nextH = Math.max(Math.round(entry.contentRect.height), 1);
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
            renderer.setSize(nextW, nextH, false);
          });
          resizeObserver.observe(host);
        }

        const renderLoop = () => {
          if (disposed || !renderer || !scene) return;
          rafId = requestAnimationFrame(renderLoop);
          orbit.update();
          renderer.render(scene, camera);
        };
        renderLoop();
      } catch (cause) {
        if (disposed || controller.signal.aborted) return;
        const message = cause instanceof Error ? cause.message : String(cause);
        if (/draco|KHR_draco_mesh_compression/i.test(message)) {
          setErrorMessage(
            'This .glb uses Draco mesh compression and cannot be decoded in strict-CSP preview mode. Download the .glb file directly to inspect it in Blender or a local viewer.',
          );
        } else {
          setErrorMessage(message || 'Could not render 3D preview.');
        }
        setStatus('error');
      }
    }

    void boot();

    return () => {
      disposed = true;
      controller.abort();
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      resetCameraRef.current = null;
      controlsRef.current = null;
      if (loadedRootRef.current) {
        disposeThreeObjectTree(loadedRootRef.current);
        loadedRootRef.current = null;
      }
      if (scene) {
        scene.clear();
        scene = null;
      }
      envTarget?.dispose();
      pmremGenerator?.dispose();
      controls?.dispose();
      if (renderer) {
        if (onContextLost) {
          renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
        }
        renderer.dispose();
        renderer.domElement.remove();
        renderer = null;
      }
    };
  }, [src, webglAvailable, retryNonce]);

  const toggleAutoRotate = useCallback(() => {
    setAutoRotate((prev) => {
      const next = !prev;
      setAnnouncement(next ? 'Auto-rotate enabled.' : 'Auto-rotate paused.');
      return next;
    });
  }, []);

  const handleCanvasPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (status !== 'ready') return;
      if (!event.isPrimary || event.button !== 0) {
        // Multi-touch (pinch-zoom) or secondary pointer input during a primary gesture must
        // preserve the tracked pointer as a drag rather than clearing it into a false tap.
        if (pointerDownRef.current) {
          pointerDownRef.current.dragged = true;
        }
        return;
      }
      lastPointerWasDragRef.current = false;
      pointerDownRef.current = {
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
        button: event.button,
        dragged: false,
      };
    },
    [status],
  );

  const handleCanvasPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    if (!start || start.pointerId !== event.pointerId || start.dragged) return;
    if (!isCanvasTapGesture(event.clientX - start.x, event.clientY - start.y, start.button)) {
      start.dragged = true;
    }
  }, []);

  const handleCanvasPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = pointerDownRef.current;
      if (!start || start.pointerId !== event.pointerId) return;
      pointerDownRef.current = null;
      if (status !== 'ready') return;
      lastPointerWasDragRef.current =
        start.dragged ||
        !isCanvasTapGesture(event.clientX - start.x, event.clientY - start.y, start.button);
    },
    [status],
  );

  const handleCanvasPointerCancel = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerDownRef.current?.pointerId === event.pointerId) {
      pointerDownRef.current = null;
      lastPointerWasDragRef.current = false;
    }
  }, []);

  const handleCanvasClick = useCallback(() => {
    if (status !== 'ready') return;
    const wasDrag = lastPointerWasDragRef.current;
    lastPointerWasDragRef.current = false;
    hostRef.current?.focus({ preventScroll: true });
    if (wasDrag) {
      // OrbitControls updates only the WebGL framebuffer on drag; record the completed orbit in
      // DOM state on click so analytics never misclassifies a 3D orbit drag as a dead click.
      setOrbitInteractionCount((prev) => prev + 1);
      return;
    }
    toggleAutoRotate();
  }, [status, toggleAutoRotate]);

  const handleCanvasKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (status !== 'ready') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        resetCameraRef.current?.();
        setAnnouncement('Camera view reset.');
      } else if (event.code === 'Space') {
        event.preventDefault();
        toggleAutoRotate();
      } else if (event.key === 'w' || event.key === 'W') {
        event.preventDefault();
        setWireframe((prev) => {
          const next = !prev;
          setAnnouncement(next ? 'Wireframe enabled.' : 'Wireframe disabled.');
          return next;
        });
      }
    },
    [status, toggleAutoRotate],
  );

  if (status === 'no-webgl') {
    return (
      <Model3dFallbackCard
        src={src}
        poster={poster}
        publicPreview={publicPreview}
        title={title}
        downloadName={downloadName}
        byteLength={byteLength}
        reason="Interactive WebGL preview is unavailable in this browser environment. Download the verified .glb asset to inspect it locally."
        showDownload={showDownload}
        downloading={downloading}
        onDownload={onDownload}
      />
    );
  }

  const attachmentHref = buildMediaDownloadUrl(src);
  const displayBytes = formatGlbByteSize(stats?.byteLength ?? byteLength);
  const variantClass =
    variant === 'expanded' ? styles.expanded : variant === 'compact' ? styles.compact : '';
  const privacyClasses = publicPreview ? '' : 'og-private-content ph-no-capture';
  const downloadPrivacyClass = publicPreview ? '' : ' ph-no-capture';

  return (
    <div
      className={`${styles.viewer} ${variantClass} ${privacyClasses}`.trim()}
      data-og-private={publicPreview ? undefined : 'true'}
      data-testid="model-3d-viewer"
      aria-label={title}
    >
      <div className={styles.stageWrap}>
        <div
          ref={hostRef}
          tabIndex={0}
          role="application"
          aria-label={`${title}. Interactive 3D canvas. Click or press Space to toggle auto-rotate, press R to reset view, or W to toggle wireframe.`}
          className={styles.canvasHost}
          data-rotating={autoRotate ? 'true' : 'false'}
          data-orbit-interactions={orbitInteractionCount}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerCancel}
          onClick={handleCanvasClick}
          onKeyDown={handleCanvasKeyDown}
        />
        <span className={styles.srOnly} role="status" aria-live="polite">
          {announcement}
        </span>

        {status === 'loading' && (
          <div className={styles.overlay} role="status">
            {poster && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={poster}
                alt=""
                aria-hidden="true"
                className={styles.loadingPoster}
                decoding="async"
              />
            )}
            <div className={styles.overlayInner}>
              <span className={styles.badge}>
                <Icon name="box" size={14} />
                {publicPreview ? 'Loading interactive 3D preview…' : 'Loading 3D mesh…'}
              </span>
              <p>
                {publicPreview
                  ? 'Fetching curated .glb preview and preparing studio view.'
                  : 'Fetching private .glb model and preparing WebGL studio view.'}
              </p>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className={styles.overlay} role="alert">
            {poster && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={poster} alt={title} className={styles.loadingPoster} decoding="async" />
            )}
            <div className={styles.overlayInner}>
              <span className={styles.badge}>
                <Icon name="box" size={14} />
                3D preview unavailable
              </span>
              <p>{errorMessage}</p>
              <button
                type="button"
                className={styles.btn}
                onClick={() => setRetryNonce((prev) => prev + 1)}
              >
                Retry preview
              </button>
            </div>
          </div>
        )}

        {status === 'ready' && stats && (
          <>
            <div className={styles.statsOverlay}>
              <span className={styles.statPill}>
                {stats.triangles.toLocaleString('en-US')} tris
              </span>
              <span className={styles.statPill}>
                {stats.vertices.toLocaleString('en-US')} verts
              </span>
              {stats.materials > 0 && (
                <span className={styles.statPill}>
                  {stats.materials} {stats.materials === 1 ? 'mat' : 'mats'}
                </span>
              )}
              {displayBytes && <span className={styles.statPill}>{displayBytes}</span>}
            </div>
            <span className={styles.hintOverlay}>{model3dHintText(autoRotate)}</span>
          </>
        )}
      </div>

      <div className={styles.toolbar} role="toolbar" aria-label="3D viewer controls">
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.btn}
            aria-pressed={autoRotate}
            disabled={status !== 'ready'}
            onClick={toggleAutoRotate}
          >
            Auto-rotate
          </button>
          <button
            type="button"
            className={styles.btn}
            aria-pressed={wireframe}
            disabled={status !== 'ready'}
            onClick={() => {
              setWireframe((prev) => {
                const next = !prev;
                setAnnouncement(next ? 'Wireframe enabled.' : 'Wireframe disabled.');
                return next;
              });
            }}
          >
            Wireframe
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={status !== 'ready'}
            onClick={() => {
              resetCameraRef.current?.();
              setAnnouncement('Camera view reset.');
            }}
          >
            Reset view
          </button>
        </div>

        {showDownload && (
          <div className={styles.controls}>
            {onDownload ? (
              <button
                type="button"
                className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
                disabled={downloading}
                aria-busy={downloading || undefined}
                onClick={onDownload}
              >
                {downloading ? 'Downloading…' : 'Download .glb'}
              </button>
            ) : attachmentHref ? (
              <a
                className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
                href={attachmentHref}
                download={downloadName}
                rel="noreferrer"
              >
                Download .glb
              </a>
            ) : isAllowedGlbSourceUrl(src) ? (
              <a
                className={`${styles.btn} ${styles.downloadLink}${downloadPrivacyClass}`}
                href={src}
                download={downloadName}
                target="_blank"
                rel="noreferrer"
              >
                Download .glb
              </a>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
