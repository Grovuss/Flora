import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { modelFileUrl, type ModelManifest } from '@/utils/itemCache';

export type View = 'body' | 'face' | 'back';

/**
 * A Roblox 3D model (avatar or item), drawn from files in the item cache.
 * Drag to turn it; `view` frames the whole body, the face, or the back.
 */
export function Model3D({
  manifest,
  view = 'body',
  label,
  poster,
}: {
  manifest: ModelManifest;
  view?: View;
  label: string;
  /** A picture shown until the model is ready (and if it can't be drawn). */
  poster?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<(v: View) => void>(() => {});
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let alive = true;
    setState('loading');
    const urls: string[] = [];

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // Neutral white light only, so clothing keeps the colors it has on Roblox.
    scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(2, 4, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5);
    rim.position.set(-3, 2, -4);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;

    let raf = 0;
    const draw = () => {
      raf = 0;
      if (controls.update()) request();
      renderer.render(scene, camera);
    };
    const request = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    controls.addEventListener('change', request);

    const resize = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      request();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // Frames the model from its bounding box: whole body, head close-up, or from behind.
    let box = new THREE.Box3();
    frame.current = (v: View) => {
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const target =
        v === 'face' ? new THREE.Vector3(center.x, box.max.y - size.y * 0.14, center.z) : center.clone();
      const span = v === 'face' ? size.y * 0.32 : Math.max(size.y, size.x) * 1.08;
      const dist = span / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      // Roblox models face -Z, so the front view looks from that side.
      const dir = v === 'back' ? 1 : -1;
      camera.position.set(target.x, target.y + size.y * 0.04, target.z + dir * dist);
      controls.target.copy(target);
      controls.minDistance = dist * 0.4;
      controls.maxDistance = dist * 2.5;
      controls.update();
      request();
    };

    (async () => {
      try {
        // Every file the model names is swapped for its cached copy.
        const files = new Map<string, string>();
        for (const hash of [manifest.obj, manifest.mtl, ...manifest.textures]) {
          const url = await modelFileUrl(hash);
          urls.push(url);
          files.set(hash, url);
        }
        if (!alive) return;
        const manager = new THREE.LoadingManager();
        manager.setURLModifier((u) => {
          const hash = u.split('/').pop() ?? u;
          return files.get(hash) ?? u;
        });
        const materials = await new MTLLoader(manager).loadAsync(files.get(manifest.mtl)!);
        materials.preload();
        const obj = await new OBJLoader(manager).setMaterials(materials).loadAsync(files.get(manifest.obj)!);
        if (!alive) return;
        obj.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of list) {
            const mat = m as THREE.MeshPhongMaterial;
            if (mat.map) {
              mat.map.colorSpace = THREE.SRGBColorSpace;
              // The texture already has the final colors; a tinted Kd would recolor clothing.
              mat.color?.setRGB(1, 1, 1);
            }
            if (mat.specular) mat.specular.setRGB(0.08, 0.08, 0.08);
            mat.shininess = 12;
            mat.transparent = mat.opacity < 1;
          }
        });
        scene.add(obj);
        box = new THREE.Box3().setFromObject(obj);
        resize();
        frame.current(view);
        setState('ready');
        // Textures finish decoding after the first frame.
        manager.onLoad = request;
        setTimeout(request, 300);
      } catch (err) {
        console.warn('[Flora] 3D model failed', err);
        if (alive) setState('error');
      }
    })();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of list) {
          (m as THREE.MeshPhongMaterial).map?.dispose();
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // The view changes without reloading the model; see the next effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest.obj, manifest.mtl]);

  useEffect(() => frame.current(view), [view]);

  return (
    <div className="model3d" ref={host} role="img" aria-label={label} data-state={state}>
      {state !== 'ready' && poster && <img className="model3d-poster" src={poster} alt="" />}
      {state === 'loading' && !poster && <span className="model3d-note">Loading 3D…</span>}
      {state === 'error' && !poster && <span className="model3d-note">Couldn't draw this in 3D.</span>}
    </div>
  );
}
