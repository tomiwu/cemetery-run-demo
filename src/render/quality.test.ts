import { describe, expect, it } from "vitest";
import {
  DirectionalLight,
  Fog,
  Group,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  type WebGLRenderer,
} from "three";
import { createQualityApplier } from "./quality";

function setup(): {
  ratios: number[];
  shadowMap: { enabled: boolean; type: number };
  moon: DirectionalLight;
  fog: Fog;
  lights: PointLight[];
  material: MeshStandardMaterial;
  applier: ReturnType<typeof createQualityApplier>;
} {
  const ratios: number[] = [];
  const shadowMap = { enabled: true, type: 0 };
  const renderer = {
    setPixelRatio: (value: number) => ratios.push(value),
    shadowMap,
  } as unknown as WebGLRenderer;
  const moon = new DirectionalLight();
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  const fog = new Fog("#000000", 38, 130);
  const lights = [1, 2, 3, 4, 5].map(() => new PointLight());
  const scene = new Group();
  const material = new MeshStandardMaterial();
  scene.add(new Mesh(undefined, material), moon, ...lights);
  const applier = createQualityApplier(
    renderer,
    { scene, moon, fog, pointLights: lights },
    3,
  );
  return { ratios, shadowMap, moon, fog, lights, material, applier };
}

describe("quality applier", () => {
  it("high: ratio 2, shadow map 1024, all lights", () => {
    const s = setup();
    s.applier.apply("high");
    expect(s.ratios).toEqual([2]);
    expect(s.shadowMap.enabled).toBe(true);
    expect(s.moon.castShadow).toBe(true);
    expect(s.moon.shadow.mapSize.x).toBe(1024);
    expect(s.fog.near).toBe(38);
    expect(s.lights.every((light) => light.visible)).toBe(true);
  });

  it("medium: ratio 1.5, shadow map 512", () => {
    const s = setup();
    s.applier.apply("medium");
    expect(s.ratios).toEqual([1.5]);
    expect(s.moon.shadow.mapSize.x).toBe(512);
    expect(s.moon.shadow.mapSize.y).toBe(512);
    expect(s.moon.castShadow).toBe(true);
  });

  it("low: ratio 1, no shadows, nearer fog, 2 point lights", () => {
    const s = setup();
    s.applier.apply("low");
    expect(s.ratios).toEqual([1]);
    expect(s.shadowMap.enabled).toBe(false);
    expect(s.moon.castShadow).toBe(false);
    expect(s.fog.near).toBeLessThan(38);
    expect(s.lights.map((light) => light.visible)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("goes back up: lights and shadows return", () => {
    const s = setup();
    s.applier.apply("low");
    s.applier.apply("medium");
    expect(s.shadowMap.enabled).toBe(true);
    expect(s.moon.castShadow).toBe(true);
    expect(s.moon.shadow.mapSize.x).toBe(512);
    expect(s.lights.every((light) => light.visible)).toBe(true);
    expect(s.fog.near).toBe(38);
  });

  it("rebuilds the materials only when the shadows switch", () => {
    const s = setup();
    s.applier.apply("high");
    const versionAfterFirst = s.material.version;
    s.applier.apply("medium");
    expect(s.material.version).toBe(versionAfterFirst);
    s.applier.apply("low");
    expect(s.material.version).toBeGreaterThan(versionAfterFirst);
  });

  it("uses a new device pixel ratio at once", () => {
    const s = setup();
    s.applier.apply("high");
    s.applier.setDevicePixelRatio(1.25);
    expect(s.ratios).toEqual([2, 1.25]);
  });

  it("a new ratio before the first level changes nothing", () => {
    const s = setup();
    s.applier.setDevicePixelRatio(2);
    expect(s.ratios).toEqual([]);
  });
});
