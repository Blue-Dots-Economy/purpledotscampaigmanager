import { describe, it, expect } from "vitest";
import {
  ALL_PLACES,
  chooseDistrict,
  chooseState,
  districtsOfState,
  selectedDistrict,
  selectedState,
  stateOfDistrict,
  type DistrictPlace,
} from "./campaign-geography";

// The pairing the database returns today. Uttar Pradesh is the only state with
// two districts, so it is the one that proves narrowing actually narrows.
const PLACES: DistrictPlace[] = [
  { district: "Basti", state: "Uttar Pradesh" },
  { district: "Bengaluru Rural & Davangere", state: "Karnataka" },
  { district: "Gwalior", state: "Madhya Pradesh" },
  { district: "Hyderabad", state: "Telangana" },
  { district: "Khordha", state: "Odisha" },
  { district: "Lucknow", state: "Uttar Pradesh" },
  { district: "Nellore", state: "Andhra Pradesh" },
  { district: "Not known", state: "Not known" },
  { district: "Pune", state: "Maharashtra" },
];

describe("campaign geography filters", () => {
  it("finds the state a district sits in", () => {
    expect(stateOfDistrict(PLACES, "Basti")).toBe("Uttar Pradesh");
    expect(stateOfDistrict(PLACES, "Hyderabad")).toBe("Telangana");
  });

  it("treats an unknown name as not a district", () => {
    expect(stateOfDistrict(PLACES, "Uttar Pradesh")).toBeNull();
    expect(stateOfDistrict(PLACES, "Nowhere")).toBeNull();
  });

  it("narrows the district list to the chosen state", () => {
    expect(districtsOfState(PLACES, "Uttar Pradesh")).toEqual(["Basti", "Lucknow"]);
    expect(districtsOfState(PLACES, "Telangana")).toEqual(["Hyderabad"]);
  });

  it("offers every district before a state is chosen", () => {
    expect(districtsOfState(PLACES, ALL_PLACES)).toHaveLength(PLACES.length);
  });

  it("sorts districts A–Z without repeating one", () => {
    const all = districtsOfState(PLACES, ALL_PLACES);
    expect(all).toEqual([...all].sort((a, b) => a.localeCompare(b)));
    expect(new Set(all).size).toBe(all.length);
  });

  it("shows the implied state when a district is the filter", () => {
    expect(selectedState(PLACES, "Lucknow")).toBe("Uttar Pradesh");
    expect(selectedState(PLACES, "Uttar Pradesh")).toBe("Uttar Pradesh");
    expect(selectedState(PLACES, ALL_PLACES)).toBe(ALL_PLACES);
  });

  it("shows a district only when one is actually chosen", () => {
    expect(selectedDistrict(PLACES, "Lucknow")).toBe("Lucknow");
    expect(selectedDistrict(PLACES, "Uttar Pradesh")).toBe(ALL_PLACES);
    expect(selectedDistrict(PLACES, ALL_PLACES)).toBe(ALL_PLACES);
  });

  it("drops the district when the state changes", () => {
    const afterDistrict = chooseDistrict("Lucknow", "Uttar Pradesh");
    expect(afterDistrict).toBe("Lucknow");
    const afterState = chooseState("Telangana");
    expect(selectedDistrict(PLACES, afterState)).toBe(ALL_PLACES);
  });

  it("clearing the district falls back to its state, not to the whole country", () => {
    expect(chooseDistrict(ALL_PLACES, "Uttar Pradesh")).toBe("Uttar Pradesh");
    expect(chooseDistrict(ALL_PLACES, ALL_PLACES)).toBe(ALL_PLACES);
  });

  it("no district shares a name with a state", () => {
    const states = new Set(PLACES.map((p) => p.state));
    const clashes = PLACES.filter((p) => p.district !== p.state && states.has(p.district));
    expect(clashes).toEqual([]);
  });
});
