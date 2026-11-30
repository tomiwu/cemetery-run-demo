import {
  PCFShadowMap,
  type DirectionalLight,
  type Fog,
  type Material,
  type Object3D,
  type PointLight,
  type WebGLRenderer,
} from "three";
import {
  levelSettings,
  pixelRatioFor,
  type QualityLevel,
} from "../logic/quality";

/** The parts of the game scene that a quality level changes. */
export interface QualityTargets {
  /** The root of the scene. A change of the shadow mode rebuilds its materials. */
  scene: Object3D;
  moon: DirectionalLight;
  fog: Fog;
  /** All real point lights, most important first. A low level keeps only the first ones. */
  pointLights: readonly PointLight[];
}

export interface QualityApplier {
  /** Set the renderer, the lights and the shadows to a level. No reload. */
  apply: (level: QualityLevel) => void;
  /** Use this device pixel ratio from now on (the screen can change) and apply the level again. */
  setDevicePixelRatio: (ratio: number) => void;
}

/**
 * Applies a quality level without a reload (PRD D14). The look stays the same: the same colours,
 * the same lights and the same glow patches. Only the cost changes.
 */
export function createQualityApplier(
  renderer: WebGLRenderer,
  targets: QualityTargets,
  devicePixelRatio: number,
): QualityApplier {
  let ratio = devicePixelRatio;
  let current: QualityLevel | null = null;

  const apply = (level: QualityLevel): void => {
    const settings = levelSettings(level);
    renderer.setPixelRatio(pixelRatioFor(level, ratio));

    const shadows = settings.shadowType !== "off";
    const shadowsChanged =
      current === null || renderer.shadowMap.enabled !== shadows;
    renderer.shadowMap.enabled = shadows;
    renderer.shadowMap.type = PCFShadowMap;
    targets.moon.castShadow = shadows;
    if (shadows) {
      const { shadow } = targets.moon;
      if (shadow.mapSize.x !== settings.shadowMapSize) {
        // The old map has the old size: free it, the next frame makes a new one.
        shadow.map?.dispose();
        shadow.map = null;
        shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
      }
    }

    targets.fog.near = settings.fogNear;

    targets.pointLights.forEach((light, index) => {
      light.visible = index < settings.maxPointLights;
    });

    if (shadowsChanged) {
      // The shader code differs with and without shadows.
      targets.scene.traverse((object) => {
        const material = (object as { material?: Material | Material[] })
          .material;
        for (const item of Array.isArray(material) ? material : [material]) {
          if (item !== undefined) {
            item.needsUpdate = true;
          }
        }
      });
    }
    current = level;
  };

  return {
    apply,
    setDevicePixelRatio: (value) => {
      ratio = value;
      if (current !== null) {
        apply(current);
      }
    },
  };
}
