export const LOCATIONS_CHARTER_PATTERN = /location/i;

export function isLocationsCharter(charter: string): boolean {
  return LOCATIONS_CHARTER_PATTERN.test(charter);
}
