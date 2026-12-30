import { timezones } from './mapping/timezones';
import { geo } from './mapping/geo';
import { UnknownAirportError } from './errors';

const GEO_IATAS = Object.keys(geo);

export interface AirportInfo {
  timezone: string;
  latitude: number;
  longitude: number;
  name: string;
  city: string;
  country: string;
  countryName: string;
  continent: string;
}

/** @throws UnknownAirportError */
export function getAirportInfo(iata: string): AirportInfo {
  if (!Object.hasOwn(timezones, iata) || !Object.hasOwn(geo, iata)) {
    throw new UnknownAirportError(iata);
  }
  return { timezone: timezones[iata], ...geo[iata] };
}

export interface Airport extends AirportInfo {
  iata: string;
}

export function getAllAirports(): Airport[] {
  const all: Airport[] = [];
  for (const iata of GEO_IATAS) {
    const tz = timezones[iata];
    const g = geo[iata];
    if (!tz || !g) continue;
    all.push({ iata, timezone: tz, ...g });
  }
  return all;
}
