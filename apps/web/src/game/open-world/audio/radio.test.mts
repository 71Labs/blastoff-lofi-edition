import { describe, expect, it } from "vitest";
import { RADIO_OFF, STATIONS, cycleStation, stationName, stationPosition } from "./radio";

describe("the car radio", () => {
  it("cycles Thaw FM → Island Wave → Off → Thaw FM, and back the other way", () => {
    expect(STATIONS.map((s) => s.name)).toEqual(["Thaw FM", "Island Wave"]);
    expect(cycleStation(0, 1)).toBe(1);
    expect(cycleStation(1, 1)).toBe(RADIO_OFF);
    expect(cycleStation(RADIO_OFF, 1)).toBe(0);
    expect(cycleStation(0, -1)).toBe(RADIO_OFF);
    expect(cycleStation(RADIO_OFF, -1)).toBe(1);
    expect(stationName(RADIO_OFF)).toBe("Radio off");
  });

  it("keeps the playlist on a clock that never stops", () => {
    expect(stationPosition([120, 100], 30)).toEqual({ track: 0, offset: 30 });
    expect(stationPosition([120, 100], 130)).toEqual({ track: 1, offset: 10 });
    expect(stationPosition([120, 100], 225)).toEqual({ track: 0, offset: 5 });
    // An unknown length counts as two minutes.
    expect(stationPosition([0, 0], 125).track).toBe(1);
    expect(stationPosition([], 10)).toEqual({ track: 0, offset: 0 });
  });
});
