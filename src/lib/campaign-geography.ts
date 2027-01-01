/**
 * State and district for the Campaign Overview filters.
 *
 * Call rows carry no geography of their own — `city_campaign` is null on every
 * one of the 189,827 of them, and no call table shares a key with any table that
 * has a district or a state. What the calls do carry is the campaign name, and
 * the team names every campaign after the district it ran in. The database reads
 * the district out of that name (see `campaign_district`) and hands the pairing
 * back with the filter options, so this file holds no map of its own: one list,
 * in the database, is the only place a wrong district has to be corrected.
 *
 * Both controls write into a single filter value, the narrowest place chosen:
 * "all", a state name, or a district name. That is exactly what the RPCs take —
 * a state matches every district in it, a district matches only itself — so
 * nothing downstream has to know which of the two the user picked.
 */

export interface DistrictPlace {
  district: string;
  state: string;
}

export const ALL_PLACES = "all";

/** The state the district sits in, or null if it is not a district we know. */
export function stateOfDistrict(places: DistrictPlace[], district: string): string | null {
  return places.find((p) => p.district === district)?.state ?? null;
}

/** Districts to offer once a state is chosen; every district when it is not. */
export function districtsOfState(places: DistrictPlace[], state: string): string[] {
  const inScope = state === ALL_PLACES ? places : places.filter((p) => p.state === state);
  return inScope.map((p) => p.district).sort((a, b) => a.localeCompare(b));
}

/**
 * Which state the State control should show for the current filter value.
 * A district selection implies its state, so the control stays filled in.
 */
export function selectedState(places: DistrictPlace[], value: string): string {
  if (value === ALL_PLACES) return ALL_PLACES;
  return stateOfDistrict(places, value) ?? value;
}

/** Which district the District control should show — only when one is chosen. */
export function selectedDistrict(places: DistrictPlace[], value: string): string {
  return stateOfDistrict(places, value) ? value : ALL_PLACES;
}

/**
 * The filter value after the State control changes. Dropping to a different
 * state has to drop the district with it, or the two controls would disagree.
 */
export function chooseState(nextState: string): string {
  return nextState;
}

/**
 * The filter value after the District control changes. Clearing the district
 * falls back to the state it sat in rather than to the whole country.
 */
export function chooseDistrict(nextDistrict: string, currentState: string): string {
  return nextDistrict === ALL_PLACES ? currentState : nextDistrict;
}
