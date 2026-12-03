import {
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  Color,
} from "three";
import { CONFIG } from "../config";
import { leafAt, leafCount, makeLeaves } from "../logic/leaves";
import { createRandom } from "../logic/random";

export interface LeafLayer {
  mesh: InstancedMesh;
  /** Move the leaves for the time in seconds, in a box around the centre. */
  update: (seconds: number, centre: { x: number; z: number }) => void;
  /** Fewer leaves for players who ask for less motion. */
  setReduced: (reduced: boolean) => void;
}

/**
 * Slow dry leaves, drawn as one InstancedMesh with at most `CONFIG.leaves.max` instances: one
 * draw call. The motion is pure (`logic/leaves.ts`); this file only writes the matrices.
 */
export function createLeafLayer(reduced: boolean): LeafLayer {
  const settings = CONFIG.leaves;
  const leaves = makeLeaves(settings.max, createRandom(settings.seed));
  const geometry = new PlaneGeometry(
    settings.leafSize,
    settings.leafSize * 1.4,
  );
  const material = new MeshBasicMaterial({
    side: DoubleSide,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
  });
  const mesh = new InstancedMesh(geometry, material, settings.max);
  mesh.name = "leaves";
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  settings.colors.forEach((hex, index) => {
    // The colours go round, so that the leaves have different tones.
    for (let i = index; i < settings.max; i += settings.colors.length) {
      mesh.setColorAt(i, new Color(hex));
    }
  });
  let shown = leafCount(reduced, settings);
  mesh.count = shown;

  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const euler = new Euler();
  const position = new Vector3();
  const scale = new Vector3();

  return {
    mesh,
    update(seconds, centre) {
      for (let i = 0; i < shown; i += 1) {
        const leaf = leaves[i];
        if (leaf === undefined) {
          continue;
        }
        const place = leafAt(leaf, seconds, centre, settings.area);
        euler.set(Math.PI / 2 + place.tumble, place.turn, 0);
        quaternion.setFromEuler(euler);
        position.set(place.x, place.y, place.z);
        scale.setScalar(leaf.scale);
        matrix.compose(position, quaternion, scale);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    setReduced(value) {
      shown = leafCount(value, settings);
      mesh.count = shown;
    },
  };
}
