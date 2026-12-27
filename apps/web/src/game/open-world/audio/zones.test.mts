import { campaign, openWorld } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { DISTRICT_BEDS, DISTRICT_FAMILY, bedWeights, districtIdAt, groundSurface, musicFamilyAt, preloadDistricts, strideAt, structureSurface, zoneMap, type ZoneProbe } from "./zones";
import { ALL_SPEC_IDS } from "./spec-ids";

const ch = campaign.buildChapter1();
const map = zoneMap(ch);
const f = ch.world.field;

/** What the beds see standing at (x, z) m on the ground. */
function probeAt(x: number, z: number, lift = 0): ZoneProbe {
  const mx = Math.round(x * 1000);
  const mz = Math.round(z * 1000);
  const ground = openWorld.heightAt(f, mx, mz) / 1000;
  const coast = ch.coast[openWorld.vertexIndex(f, Math.round((mx - f.originXMilli) / f.cellMilli), Math.round((mz - f.originZMilli) / f.cellMilli))]! / 1000;
  return { x, y: Math.max(ground, 0) + lift, z, ground, coast, groundClass: openWorld.groundAt(f, mx, mz) };
}
const centre = (id: string) => {
  const d = ch.districts.find((x) => x.id === id)!;
  return { x: d.centre.x / 1000, z: d.centre.z / 1000 };
};

describe("the ambience beds by place", () => {
  it("washes waves along Thaw Cove and quiets them inland", () => {
    const beach = bedWeights(map, probeAt(centre("crash-beach").x, centre("crash-beach").z + 40));
    expect(beach["amb-beach-waves"]).toBeGreaterThan(0.4);
    const inland = bedWeights(map, probeAt(centre("crew-quarters").x, centre("crew-quarters").z));
    expect(inland["amb-beach-waves"]).toBeLessThan(beach["amb-beach-waves"]);
  });

  it("blows the wind on Signal Hill, hums round the Motor Pool and the Container Yard, pumps at the Pump Station", () => {
    expect(bedWeights(map, probeAt(centre("signal-hill").x, centre("signal-hill").z))["amb-wind-hill"]).toBeGreaterThan(0.9);
    expect(bedWeights(map, probeAt(centre("motor-pool").x, centre("motor-pool").z))["amb-industrial-hum"]).toBe(1);
    expect(bedWeights(map, probeAt(centre("container-yard").x, centre("container-yard").z))["amb-industrial-hum"]).toBe(1);
    expect(bedWeights(map, probeAt(centre("pump-station").x, centre("pump-station").z))["amb-pump-station"]).toBe(1);
    expect(bedWeights(map, probeAt(centre("launch-plaza").x, centre("launch-plaza").z))["amb-launch-plaza"]).toBe(1);
    expect(bedWeights(map, probeAt(centre("crew-quarters").x, centre("crew-quarters").z))["amb-industrial-hum"]).toBe(0);
  });

  it("echoes the caves by the Sea Caves, and the wind blows harder up high", () => {
    const caves = ch.landmarks.find((l) => l.id === "sea-caves")!;
    expect(bedWeights(map, probeAt(caves.x / 1000, caves.z / 1000))["amb-caves"]).toBe(1);
    const low = bedWeights(map, probeAt(centre("crew-quarters").x, centre("crew-quarters").z));
    const high = bedWeights(map, probeAt(centre("crew-quarters").x, centre("crew-quarters").z, 40));
    expect(high["amb-wind-hill"]).toBeGreaterThan(low["amb-wind-hill"]);
  });

  it("names every district's beds from the spec", () => {
    for (const d of ch.districts) {
      expect(DISTRICT_BEDS[d.id], d.id).toBeDefined();
      for (const b of DISTRICT_BEDS[d.id]!) expect(ALL_SPEC_IDS.has(b), b).toBe(true);
    }
  });
});

describe("the music's family and the preload", () => {
  it("gives every district a family, and open country its nearest", () => {
    for (const d of ch.districts) {
      expect(DISTRICT_FAMILY[d.id], d.id).toBeDefined();
      const c = centre(d.id);
      expect(districtIdAt(map, c.x, c.z)).toBe(d.id);
      expect(musicFamilyAt(map, c.x, c.z, 200)).toBe(DISTRICT_FAMILY[d.id]);
    }
    // West Bay is no district's: by the sea, the coast's music.
    const bay = ch.landmarks.find((l) => l.id === "west-bay")!;
    expect(districtIdAt(map, bay.x / 1000, bay.z / 1000)).toBeNull();
    expect(musicFamilyAt(map, bay.x / 1000, bay.z / 1000, 10)).toBe("coast");
  });

  it("preloads your district, and a neighbour once you're coming up on it", () => {
    const c = centre("motor-pool");
    expect(preloadDistricts(map, c.x, c.z)).toEqual(["motor-pool"]);
    const pump = centre("pump-station");
    expect(preloadDistricts(map, pump.x, pump.z)).toEqual(["pump-station", "launch-plaza"]);
    // Between two of them, from either one: the other is asked for before its edge.
    const yard = centre("container-yard");
    const along = (t: number) => preloadDistricts(map, c.x + (yard.x - c.x) * t, c.z + (yard.z - c.z) * t);
    expect(along(0.25)[0]).toBe("motor-pool");
    expect(along(0.6)).toContain("container-yard");
    expect(along(0.75)[0]).toBe("container-yard");
  });
});

describe("footsteps", () => {
  it("maps the ground and the structures to a surface", () => {
    expect(groundSurface(campaign.GROUND.sand)).toBe("sand");
    expect(groundSurface(campaign.GROUND.grass)).toBe("grass");
    expect(groundSurface(campaign.GROUND.asphalt)).toBe("concrete");
    expect(structureSurface("hut", null)).toBe("wood");
    expect(structureSurface("tank", null)).toBe("metal");
    expect(structureSurface("block", "containers")).toBe("metal");
    expect(structureSurface("block", "wall")).toBe("concrete");
  });

  it("strides longer the faster you go, so steps come quicker but not as fast as the speed", () => {
    expect(strideAt(6)).toBeGreaterThan(strideAt(1.5));
    expect(6 / strideAt(6)).toBeGreaterThan(1.5 / strideAt(1.5));
  });
});
