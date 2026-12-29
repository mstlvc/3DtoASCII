import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { AsciiSettings, BuiltinModelId, LightingPresetId } from "./types";

interface LightRig {
  ambient: [number, number];
  key: [number, number, [number, number, number]];
  rimLeft: [number, number, [number, number, number]];
  rimRight: [number, number, [number, number, number]];
  crown: [number, number, [number, number, number]];
  under: [number, number, [number, number, number]];
}

const LIGHT_RIGS: Record<LightingPresetId, LightRig> = {
  neon: {
    ambient: [0x14192e, 0.05],
    key: [0xffcfa0, 1.05, [2.8, 2.2, 3.4]],
    rimLeft: [0x00e5ff, 1.75, [-4.4, 1.8, -1.0]],
    rimRight: [0xf43fff, 1.65, [4.4, 1.1, -1.2]],
    crown: [0x60a5fa, 0.58, [0, 5.2, -1.2]],
    under: [0x7c3aed, 0.22, [0, -4.0, 2.0]],
  },
  studio: {
    ambient: [0xffffff, 0.04],
    key: [0xfff4e0, 1.18, [2.9, 2.6, 3.2]],
    rimLeft: [0xcde4ff, 0.9, [-4.5, 2.6, -1.8]],
    rimRight: [0xffe4d1, 0.65, [4.5, 2.2, -1.8]],
    crown: [0xffffff, 0.68, [0, 5.6, -1.4]],
    under: [0x64748b, 0.14, [0, -4.5, 0.5]],
  },
  crimson: {
    ambient: [0x1c0810, 0.05],
    key: [0xff5a7a, 1.12, [2.7, 2.4, 3.2]],
    rimLeft: [0xff9e00, 1.55, [-4.6, 2.0, -1.1]],
    rimRight: [0x9d4edd, 1.45, [4.6, 1.2, -1.4]],
    crown: [0xffccd5, 0.55, [0, 5.2, -1.3]],
    under: [0x590d22, 0.2, [0, -4.5, 1.5]],
  },
  arctic: {
    ambient: [0x081522, 0.05],
    key: [0xdff8ff, 1.02, [2.6, 2.5, 3.3]],
    rimLeft: [0x00f5d4, 1.65, [-4.6, 1.8, -1.1]],
    rimRight: [0x3b82f6, 1.55, [4.6, 2.0, -1.2]],
    crown: [0xa5f3fc, 0.62, [0, 5.5, -1.3]],
    under: [0x0e7490, 0.18, [0, -4.5, 1.5]],
  },
  mono: {
    ambient: [0xffffff, 0.03],
    key: [0xffffff, 1.18, [2.8, 2.6, 3.1]],
    rimLeft: [0xffffff, 0.85, [-5.0, 3.2, -2.2]],
    rimRight: [0xffffff, 0.72, [5.0, 3.2, -2.2]],
    crown: [0xffffff, 0.68, [0, 5.6, -1.4]],
    under: [0xffffff, 0.08, [0, -4.5, 0.5]],
  },
};

const TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
  "aoMap",
  "alphaMap",
  "bumpMap",
  "displacementMap",
  "envMap",
  "lightMap",
  "specularMap",
  "specularColorMap",
  "specularIntensityMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "anisotropyMap",
  "transmissionMap",
  "thicknessMap",
] as const;

function hasRenderableGeometry(obj: THREE.Object3D): boolean {
  let found = false;
  obj.traverse((child) => {
    if (found) return;
    if ((child as THREE.InstancedMesh).isInstancedMesh) {
      const inst = child as THREE.InstancedMesh;
      if (inst.count > 0 && (inst.geometry?.getAttribute("position")?.count ?? 0) > 0) {
        found = true;
      }
      return;
    }
    const renderable = child as THREE.Mesh | THREE.Line | THREE.Points;
    if (
      ((renderable as THREE.Mesh).isMesh ||
        (renderable as THREE.Line).isLine ||
        (renderable as THREE.Points).isPoints) &&
      (renderable.geometry?.getAttribute("position")?.count ?? 0) > 0
    ) {
      found = true;
    }
  });
  return found;
}

function disposeMaterial(mat: THREE.Material, seenTextures = new Set<THREE.Texture>()): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const slot of TEXTURE_SLOTS) {
    const tex = rec[slot];
    if (tex instanceof THREE.Texture && !seenTextures.has(tex)) {
      seenTextures.add(tex);
      const img = tex.image as { close?: () => void } | undefined;
      if (img && typeof img.close === "function") {
        img.close();
      }
      tex.dispose();
    }
  }
  mat.dispose();
}

function disposeObject(obj: THREE.Object3D): Set<THREE.Material> {
  const seenMats = new Set<THREE.Material>();
  const seenTextures = new Set<THREE.Texture>();
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenSkeletons = new Set<THREE.Skeleton>();
  obj.traverse((child) => {
    const geomOwner = child as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
      isSkinnedMesh?: boolean;
      skeleton?: THREE.Skeleton;
    };
    if (geomOwner.geometry && !seenGeos.has(geomOwner.geometry)) {
      seenGeos.add(geomOwner.geometry);
      geomOwner.geometry.dispose();
    }
    if (geomOwner.isSkinnedMesh && geomOwner.skeleton && !seenSkeletons.has(geomOwner.skeleton)) {
      seenSkeletons.add(geomOwner.skeleton);
      geomOwner.skeleton.dispose();
    }
    if ((child as THREE.InstancedMesh).isInstancedMesh) {
      (child as THREE.InstancedMesh).dispose();
    }
    if (geomOwner.material) {
      const mats = Array.isArray(geomOwner.material) ? geomOwner.material : [geomOwner.material];
      for (const m of mats) {
        if (m && !seenMats.has(m)) {
          seenMats.add(m);
          disposeMaterial(m, seenTextures);
        }
      }
    }
  });
  return seenMats;
}

function buildProceduralModel(id: Exclude<BuiltinModelId, "head">): THREE.Group {
  const group = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({
    color: 0xeaf0ff,
    roughness: 0.34,
    metalness: 0.25,
    side: THREE.DoubleSide,
  });

  if (id === "torusKnot") {
    const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1.15, 0.36, 180, 28, 2, 3), sharedMat);
    group.add(mesh);
  } else if (id === "gyroscope") {
    const radii = [1.55, 1.18, 0.82];
    const tilts: Array<[number, number, number]> = [
      [0.35, 0.1, 0],
      [1.1, 0.5, 0.4],
      [0.2, 1.2, 0.9],
    ];
    radii.forEach((r, idx) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.11, 20, 96), sharedMat);
      ring.rotation.set(...tilts[idx]);
      ring.name = `ring-${idx}`;
      group.add(ring);
    });
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 2), sharedMat);
    core.name = "core";
    group.add(core);
  } else if (id === "helix") {
    const turns = 3.2;
    const count = 26;
    const height = 3.3;
    const radius = 1.02;
    const sphereGeo = new THREE.SphereGeometry(0.18, 16, 16);
    const cylGeo = new THREE.CylinderGeometry(0.055, 0.055, radius * 2, 10);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const ang = t * Math.PI * 2 * turns;
      const y = (t - 0.5) * height;
      const x = Math.cos(ang) * radius;
      const z = Math.sin(ang) * radius;
      const s1 = new THREE.Mesh(sphereGeo, sharedMat);
      s1.position.set(x, y, z);
      const s2 = new THREE.Mesh(sphereGeo, sharedMat);
      s2.position.set(-x, y, -z);
      group.add(s1, s2);
      if (i % 2 === 0) {
        const rung = new THREE.Mesh(cylGeo, sharedMat);
        rung.position.set(0, y, 0);
        rung.rotation.z = Math.PI / 2;
        rung.rotation.y = -ang;
        group.add(rung);
      }
    }
  } else if (id === "crystal") {
    const main = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 0), sharedMat);
    main.scale.set(0.86, 1.38, 0.86);
    group.add(main);
    const orbiters = new THREE.Group();
    orbiters.name = "orbiters";
    const shardGeo = new THREE.OctahedronGeometry(0.28, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const s = new THREE.Mesh(shardGeo, sharedMat);
      s.position.set(Math.cos(a) * 1.95, Math.sin(a * 2) * 0.55, Math.sin(a) * 1.95);
      s.rotation.set(a, a * 0.7, 0);
      orbiters.add(s);
    }
    group.add(orbiters);
  }
  return group;
}

export class Scene3DController {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;

  private readonly pivot = new THREE.Group();
  private activeObject: THREE.Object3D | null = null;
  private activeId = "";
  private activeLabel = "head.glb";
  private headCache: THREE.Group | null = null;
  private headSharedMat: THREE.MeshStandardMaterial | null = null;
  private headFetchPromise: Promise<THREE.Group> | null = null;
  private loadToken = 0;
  private disposed = false;

  private readonly ambient: THREE.AmbientLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLeft: THREE.DirectionalLight;
  private readonly rimRight: THREE.DirectionalLight;
  private readonly crownLight: THREE.DirectionalLight;
  private readonly underLight: THREE.DirectionalLight;

  private readonly smoothMouse = { x: 0, y: 0 };
  private readonly targetVec = new THREE.Vector3();
  private currentLighting: LightingPresetId | "" = "";
  private elapsed = 0;
  private aspect = 16 / 9;
  private isHead = true;
  private usingDefaultView = true;

  constructor(interactionEl: HTMLElement, aspect: number) {
    this.aspect = Math.max(0.1, aspect);
    this.scene.background = null;
    this.camera = new THREE.PerspectiveCamera(42, this.aspect, 0.1, 100);
    this.camera.position.set(0, 0.1, this.idealDistance());

    this.controls = new OrbitControls(this.camera, interactionEl);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 14;
    this.controls.addEventListener("start", () => {
      this.usingDefaultView = false;
    });

    this.ambient = new THREE.AmbientLight(0xffffff, 0.2);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
    this.rimLeft = new THREE.DirectionalLight(0xffffff, 2.8);
    this.rimRight = new THREE.DirectionalLight(0xffffff, 2.8);
    this.crownLight = new THREE.DirectionalLight(0xffffff, 1.5);
    this.underLight = new THREE.DirectionalLight(0xffffff, 0.8);

    this.scene.add(
      this.ambient,
      this.keyLight,
      this.rimLeft,
      this.rimRight,
      this.crownLight,
      this.underLight,
      this.pivot
    );

    this.applyLighting("neon");
  }

  private idealDistance(): number {
    // Pull back on narrow portrait viewports so shoulders & torus rings fit horizontally.
    return this.aspect < 1 ? Math.min(9.5, 5.8 / Math.max(0.55, this.aspect)) : 5.8;
  }

  applyLighting(preset: LightingPresetId): void {
    if (this.currentLighting === preset) return;
    this.currentLighting = preset;
    const rig = LIGHT_RIGS[preset];
    this.ambient.color.setHex(rig.ambient[0]);
    this.ambient.intensity = rig.ambient[1];
    this.keyLight.color.setHex(rig.key[0]);
    this.keyLight.intensity = rig.key[1];
    this.keyLight.position.set(...rig.key[2]);
    this.rimLeft.color.setHex(rig.rimLeft[0]);
    this.rimLeft.intensity = rig.rimLeft[1];
    this.rimLeft.position.set(...rig.rimLeft[2]);
    this.rimRight.color.setHex(rig.rimRight[0]);
    this.rimRight.intensity = rig.rimRight[1];
    this.rimRight.position.set(...rig.rimRight[2]);
    this.crownLight.color.setHex(rig.crown[0]);
    this.crownLight.intensity = rig.crown[1];
    this.crownLight.position.set(...rig.crown[2]);
    this.underLight.color.setHex(rig.under[0]);
    this.underLight.intensity = rig.under[1];
    this.underLight.position.set(...rig.under[2]);
  }

  setAspect(aspect: number): void {
    this.aspect = Math.max(0.1, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    if (this.usingDefaultView) {
      this.camera.position.set(0, 0.1, this.idealDistance());
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }
  }

  resetCamera(): void {
    this.usingDefaultView = true;
    this.camera.position.set(0, 0.1, this.idealDistance());
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.pivot.rotation.set(0, 0, 0);
  }

  private mountNormalized(
    obj: THREE.Object3D,
    targetSize: number,
    preserveMaterials: boolean,
    overrideMat?: THREE.MeshStandardMaterial
  ): void {
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, 0, 0);
    obj.scale.setScalar(1);
    obj.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(obj);
    if (!hasRenderableGeometry(obj) || box.isEmpty()) {
      throw new Error("Model contains no renderable 3D geometry.");
    }

    if (this.activeObject) {
      this.pivot.remove(this.activeObject);
      if (this.activeObject !== this.headCache) {
        disposeObject(this.activeObject);
      }
      this.activeObject = null;
    }

    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetSize / maxDim;
    obj.scale.setScalar(scale);
    obj.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(obj);
    const center = scaledBox.getCenter(new THREE.Vector3());
    obj.position.sub(center);

    if (!preserveMaterials) {
      let hasVertexColors = false;
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry?.getAttribute("color")) {
          hasVertexColors = true;
        }
      });
      const mat =
        overrideMat ??
        new THREE.MeshStandardMaterial({
          color: hasVertexColors ? 0xffffff : 0xf0f4ff,
          vertexColors: hasVertexColors,
          side: THREE.DoubleSide,
          roughness: 0.46,
          metalness: 0.14,
        });
      const oldMats = new Set<THREE.Material>();
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh) {
          const prev = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const pm of prev) {
            if (pm && pm !== mat) oldMats.add(pm);
          }
          mesh.material = mat;
        }
      });
      const seenTextures = new Set<THREE.Texture>();
      for (const om of oldMats) {
        disposeMaterial(om, seenTextures);
      }
    }

    this.pivot.position.set(0, 0, 0);
    this.pivot.scale.setScalar(1);
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.add(obj);
    this.activeObject = obj;
  }

  private getHeadModel(): Promise<THREE.Group> {
    if (this.headCache) return Promise.resolve(this.headCache);
    if (this.headFetchPromise) return this.headFetchPromise;

    const headUrl = `${import.meta.env.BASE_URL}head.glb`;
    const loader = new GLTFLoader();
    this.headFetchPromise = loader
      .loadAsync(headUrl)
      .then((gltf) => {
        if (this.disposed) {
          disposeObject(gltf.scene);
          throw new DOMException("Scene disposed", "AbortError");
        }
        this.headSharedMat = new THREE.MeshStandardMaterial({
          color: 0xeaf0ff,
          side: THREE.DoubleSide,
          roughness: 0.42,
          metalness: 0.2,
        });
        this.headCache = gltf.scene;
        return gltf.scene;
      })
      .finally(() => {
        this.headFetchPromise = null;
      });
    return this.headFetchPromise;
  }

  cancelPendingLoad(): void {
    this.loadToken++;
  }

  hasActiveObject(): boolean {
    return this.activeObject !== null;
  }

  getActiveLabel(): string {
    return this.activeLabel;
  }

  isBuiltinHead(): boolean {
    return this.activeId === "head";
  }

  nudgeCamera(dAzimuth: number, dPolar: number, dZoomFactor: number): void {
    this.usingDefaultView = false;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta += dAzimuth;
    sph.phi = Math.max(0.18, Math.min(Math.PI - 0.18, sph.phi + dPolar));
    sph.radius = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, sph.radius * dZoomFactor));
    offset.setFromSpherical(sph);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  async loadBuiltin(id: BuiltinModelId, isCurrent?: () => boolean): Promise<string> {
    if (this.disposed) throw new DOMException("Scene disposed", "AbortError");
    const token = ++this.loadToken;
    if (this.activeId === id && this.activeObject) {
      return id === "head" ? "head.glb" : id;
    }

    if (id === "head") {
      const head = await this.getHeadModel();
      if (this.disposed || token !== this.loadToken || (isCurrent && !isCurrent())) {
        throw new DOMException("Superseded model load", "AbortError");
      }
      this.activeId = id;
      this.activeLabel = "head.glb";
      this.isHead = true;
      this.mountNormalized(head, 3.45, false, this.headSharedMat ?? undefined);
      return "head.glb";
    }

    const built = buildProceduralModel(id);
    if (this.disposed || token !== this.loadToken || (isCurrent && !isCurrent())) {
      disposeObject(built);
      throw new DOMException("Superseded model load", "AbortError");
    }
    this.activeId = id;
    this.activeLabel = id;
    this.isHead = false;
    this.mountNormalized(built, 3.15, true);
    return id;
  }

  async loadFile(file: File, isCurrent?: () => boolean): Promise<string> {
    if (this.disposed) throw new DOMException("Scene disposed", "AbortError");
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!["glb", "gltf", "obj", "stl"].includes(ext)) {
      throw new Error(`Unsupported 3D format ".${ext}". Use .glb, .gltf, .obj, or .stl.`);
    }

    const url = URL.createObjectURL(file);
    const token = ++this.loadToken;
    const blockedRefs: string[] = [];

    // Security & offline safety: block outbound network fetches and relative external URIs in local .glb/.gltf files.
    const uuidBlobRe = /^blob:[^/]+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((resUrl) => {
      if (resUrl === url || resUrl.startsWith("data:") || (resUrl.startsWith("blob:") && uuidBlobRe.test(resUrl))) {
        return resUrl;
      }
      blockedRefs.push(resUrl);
      return "data:,";
    });

    try {
      let obj: THREE.Object3D;
      let preserve = false;

      if (ext === "glb" || ext === "gltf") {
        const loader = new GLTFLoader(manager);
        const gltf = await loader.loadAsync(url);
        obj = gltf.scene;
        preserve = true;
        if (blockedRefs.length > 0) {
          disposeObject(obj);
          throw new Error("External glTF/GLB dependencies are unsupported; export as a single embedded .glb file.");
        }
      } else if (ext === "obj") {
        obj = await new OBJLoader(manager).loadAsync(url);
      } else {
        const geom = await new STLLoader(manager).loadAsync(url);
        geom.computeVertexNormals();
        obj = new THREE.Mesh(
          geom,
          new THREE.MeshStandardMaterial({ color: 0xeef2ff, roughness: 0.42, metalness: 0.22 })
        );
        preserve = true;
      }

      if (this.disposed || token !== this.loadToken || (isCurrent && !isCurrent())) {
        disposeObject(obj);
        throw new DOMException("Superseded 3D file load", "AbortError");
      }

      try {
        this.mountNormalized(obj, 3.35, preserve);
      } catch (err) {
        disposeObject(obj);
        if (err instanceof Error && /no renderable 3D geometry/i.test(err.message)) {
          throw new Error(`"${file.name}" contains no 3D geometry.`);
        }
        throw err;
      }
      this.activeId = `file:${file.name}`;
      this.activeLabel = file.name;
      this.isHead = false;
      this.resetCamera();
      return file.name;
    } catch (err) {
      if (this.disposed || token !== this.loadToken || (isCurrent && !isCurrent())) {
        throw new DOMException("Superseded 3D file load", "AbortError");
      }
      if (err instanceof Error && /contains no 3D geometry/i.test(err.message)) {
        throw err;
      }
      if ((ext === "glb" || ext === "gltf") && blockedRefs.length > 0) {
        throw new Error("External glTF/GLB dependencies are unsupported; export as a single embedded .glb file.");
      }
      throw new Error(`Could not load "${file.name}". Ensure it is a valid embedded .glb, .gltf, .obj, or .stl file.`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  update(delta: number, mouseX: number, mouseY: number, settings: AsciiSettings): void {
    this.applyLighting(settings.lightingPreset);
    this.controls.update();

    if (settings.paused) return;

    this.elapsed += delta;
    const mouseAlpha = 1 - Math.exp(-9 * delta);
    this.smoothMouse.x += (mouseX - this.smoothMouse.x) * mouseAlpha;
    this.smoothMouse.y += (mouseY - this.smoothMouse.y) * mouseAlpha;

    if (settings.autoOrbit) {
      this.pivot.rotation.y += delta * 0.55;
      this.pivot.rotation.x = Math.sin(this.elapsed * 0.65) * 0.12;
    } else if (settings.trackMouse) {
      this.targetVec.set(this.smoothMouse.x * 1.45, this.smoothMouse.y * 1.15, 4.4);
      if (this.isHead) {
        this.pivot.lookAt(this.targetVec);
      } else {
        const pivotAlpha = 1 - Math.exp(-5 * delta);
        this.pivot.rotation.y += (this.smoothMouse.x * 0.65 - this.pivot.rotation.y) * pivotAlpha;
        this.pivot.rotation.x += (-this.smoothMouse.y * 0.45 - this.pivot.rotation.x) * pivotAlpha;
      }
    }

    if (this.activeObject) {
      if (this.activeId === "gyroscope") {
        this.activeObject.children.forEach((child, i) => {
          if (child.name.startsWith("ring-")) {
            child.rotation.x += delta * (0.45 + i * 0.25);
            child.rotation.y += delta * (0.3 + i * 0.2);
          } else if (child.name === "core") {
            child.rotation.y -= delta * 0.9;
          }
        });
      } else if (this.activeId === "crystal") {
        const orb = this.activeObject.getObjectByName("orbiters");
        if (orb) orb.rotation.y += delta * 0.75;
      } else if (this.activeId === "helix") {
        this.activeObject.rotation.y += delta * 0.5;
      } else if (this.activeId === "torusKnot" && !settings.autoOrbit) {
        this.activeObject.rotation.y += delta * 0.22;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.loadToken++;
    this.controls.dispose();
    if (this.activeObject && this.activeObject !== this.headCache) {
      disposeObject(this.activeObject);
    }
    let disposedHeadMats = new Set<THREE.Material>();
    if (this.headCache) {
      disposedHeadMats = disposeObject(this.headCache);
      this.headCache = null;
    }
    if (this.headSharedMat && !disposedHeadMats.has(this.headSharedMat)) {
      disposeMaterial(this.headSharedMat);
    }
    this.headSharedMat = null;
    this.activeObject = null;
  }
}
