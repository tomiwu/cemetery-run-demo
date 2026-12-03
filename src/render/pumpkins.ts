import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { CONFIG } from "../config";
import type { Placement } from "../logic/map";
import { patches } from "./glow";
import { pumpkinMesh } from "./graves";
import { PALETTE } from "./palette";

/** The carved face uses the palette cell from this u value on (the body and the stem are lower). */
const FACE_U = 0.8;
/** The pumpkin file is about 0.38 m wide: a little bigger reads better from the camera. */
const SCALE = 1.25;

export interface Pumpkins {
  group: Group;
  /** Resolves when the model is in the group. It never rejects: a failed load keeps the code-made pumpkins. */
  loaded: Promise<void>;
}

/** The body and the face of a model geometry: the triangles of the carved face go to `face`. */
export function splitFace(geometry: BufferGeometry): {
  body: BufferGeometry;
  face: BufferGeometry;
} {
  const uv = geometry.getAttribute("uv");
  const index = geometry.getIndex();
  const body: number[] = [];
  const face: number[] = [];
  const count = index === null ? uv.count : index.count;
  for (let i = 0; i + 2 < count; i += 3) {
    const ids = [0, 1, 2].map((k) =>
      index === null ? i + k : index.getX(i + k),
    );
    const inFace = ids.every((id) => uv.getX(id) > FACE_U);
    (inFace ? face : body).push(...ids);
  }
  const make = (ids: number[]): BufferGeometry => {
    const part = new BufferGeometry();
    for (const name of Object.keys(geometry.attributes)) {
      part.setAttribute(name, geometry.getAttribute(name));
    }
    part.setIndex(new BufferAttribute(new Uint16Array(ids), 1));
    return part;
  };
  return { body: make(body), face: make(face) };
}

/**
 * The carved pumpkins at the graves (GLB model, 2 instanced draw calls). The face glows like a
 * candle inside: an emissive material and a soft warm patch on the ground. Until the model is
 * loaded, and when it fails to load, small code-made pumpkins stand there.
 */
export function createPumpkins(
  items: readonly Placement[],
  onProgress: (fraction: number) => void,
): Pumpkins {
  const group = new Group();
  group.name = "pumpkins";
  const fallback = pumpkinMesh(items);
  group.add(fallback);
  group.add(
    patches(
      items.map((item) => ({ x: item.x, y: 0.045, z: item.z, size: 2.4 })),
      { color: PALETTE.candleGlow, opacity: 0.45, additive: true, power: 1.8 },
    ),
  );

  const loaded = new Promise<void>((resolve) => {
    new GLTFLoader().load(
      `${import.meta.env.BASE_URL}${CONFIG.loading.pumpkinUrl}`,
      (gltf) => {
        let source: Mesh | null = null;
        gltf.scene.traverse((object: Object3D) => {
          if (source === null && object instanceof Mesh) {
            source = object;
          }
        });
        const model = source as Mesh | null;
        if (model !== null) {
          const { body, face } = splitFace(model.geometry);
          const material = model.material as MeshStandardMaterial;
          material.roughness = 1;
          const glow = new MeshStandardMaterial({
            color: "#3A2410",
            emissive: PALETTE.candle,
            emissiveIntensity: 1.6,
            roughness: 1,
          });
          const make = (
            geometry: BufferGeometry,
            mat: Material,
          ): InstancedMesh => {
            const mesh = new InstancedMesh(geometry, mat, items.length);
            const matrix = new Matrix4();
            const turn = new Quaternion();
            items.forEach((item, i) => {
              turn.setFromAxisAngle(new Vector3(0, 1, 0), item.turn);
              matrix.compose(
                new Vector3(item.x, 0, item.z),
                turn,
                new Vector3(SCALE, SCALE, SCALE),
              );
              mesh.setMatrixAt(i, matrix);
            });
            mesh.instanceMatrix.needsUpdate = true;
            return mesh;
          };
          const bodyMesh = make(body, material);
          bodyMesh.name = "pumpkin-body";
          const faceMesh = make(face, glow);
          faceMesh.name = "pumpkin-face";
          group.add(bodyMesh, faceMesh);
          group.remove(fallback);
        }
        onProgress(1);
        resolve();
      },
      (event) => {
        if (event.lengthComputable && event.total > 0) {
          // The texture loads after the file: keep the last part of the bar for it.
          onProgress((event.loaded / event.total) * 0.9);
        }
      },
      (error) => {
        console.warn("Cannot load the pumpkin model.", error);
        onProgress(1);
        resolve();
      },
    );
  });
  return { group, loaded };
}
