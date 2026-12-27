import { CylinderGeometry, IcosahedronGeometry, Mesh, MeshStandardMaterial, type Material, type Object3D, type BufferGeometry } from "three";

/**
 * Lofi's staff, 2.8 m along y and centred: a wooden shaft, a cap at each end and a chip of ice that
 * glows. OpenHero repaints the three in the skin you wear. Its materials are its own (disposeObject).
 */
export function addStaffParts(root: Object3D): void {
  const wood = new MeshStandardMaterial({ color: "#b06a3a", metalness: 0, roughness: 0.8 });
  const caps = new MeshStandardMaterial({ color: "#dfe5f2", metalness: 0.3, roughness: 0.4 });
  const ice = new MeshStandardMaterial({ color: "#7cc4ff", emissive: "#7cc4ff", emissiveIntensity: 1.1 });
  const shaft = new Mesh(new CylinderGeometry(0.055, 0.065, 2.8, 8), wood);
  root.add(shaft);
  for (const y of [-1.3, 1.3]) {
    const cap = new Mesh(new CylinderGeometry(0.13, 0.1, 0.24, 8), caps);
    cap.position.y = y;
    root.add(cap);
    const light = new Mesh(new IcosahedronGeometry(0.15, 0), ice);
    light.position.y = y * 1.14;
    root.add(light);
  }
}

/** Frees every geometry and material under `root`. */
export function disposeObject(root: Object3D): void {
  const owned = new Set<BufferGeometry | Material>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    owned.add(mesh.geometry);
    for (const material of [mesh.material].flat()) owned.add(material);
  });
  for (const item of owned) item.dispose();
}
