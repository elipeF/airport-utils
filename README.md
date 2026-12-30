# airport-utils

Convert local ISO 8601 timestamps to UTC using airport IATA codes, with airport geo-data.

## Features

- **Local → UTC** conversion only (ISO 8601 in, ISO 8601 UTC out)
- Built-in IATA→IANA timezone mapping (OPTD)
- Built-in airport geo-data: latitude, longitude, name, city, country, country name
- TypeScript 7 support, Node 22+
- Synchronous API with custom error classes
- `@date-fns/tz` under the hood
- Daily auto-updated mapping via GitHub Actions
- Vitest tests with 100% coverage
- Automated releases via semantic-release

## Installation

```bash
npm install airport-utils
```

## Usage

```ts
import {
  convertToUTC,
  convertLocalToUTCByZone,
  getAirportInfo,
  UnknownAirportError,
  InvalidTimestampError,
  UnknownTimezoneError
} from 'airport-utils';

// Convert local time to UTC
try {
  const utc = convertToUTC('2025-05-02T14:30', 'JFK');
  console.log(utc); // "2025-05-02T18:30:00Z"
} catch (err) {
  // handle UnknownAirportError or InvalidTimestampError
  // InvalidTimestampError is also thrown for nonexistent or ambiguous DST wall-clock times
}

// Convert local time by zone
try {
  const utc2 = convertLocalToUTCByZone('2025-05-02T14:30:00', 'Europe/London');
  console.log(utc2); // "2025-05-02T13:30:00Z"
} catch (err) {
  // handle UnknownTimezoneError or InvalidTimestampError
  // InvalidTimestampError is also thrown for nonexistent or ambiguous DST wall-clock times
}

// Get full airport info
try {
  const info = getAirportInfo('JFK');
  console.log(info);
  // {
  //   timezone: 'America/New_York',
  //   latitude: 40.6413,
  //   longitude: -73.7781,
  //   name: 'John F. Kennedy International Airport',
  //   city: 'New York',
  //   country: 'US',
  //   countryName: 'United States',
  //   continent: 'North America'
  // }
} catch (err) {
  // handle UnknownAirportError
}

// Get all airports
import { getAllAirports } from 'airport-utils';
const airports = getAllAirports();
console.log(airports.length); // > 8000
```

For conversion-only applications, use the lightweight subpath so the geographic dataset is not
loaded:

```ts
import { convertToUTC } from 'airport-utils/converter';
```

### API

```ts
export function convertToUTC(localIso: string, iata: string): string;

export function convertLocalToUTCByZone(localIso: string, timeZone: string): string;

export function getAirportInfo(iata: string): {
  timezone: string;
  latitude: number;
  longitude: number;
  name: string;
  city: string;
  country: string;
  countryName: string;
  continent: string;
};

export function getAllAirports(): {
  iata: string;
  timezone: string;
  latitude: number;
  longitude: number;
  name: string;
  city: string;
  country: string;
  countryName: string;
  continent: string;
}[];

export class UnknownAirportError extends Error {}
export class InvalidTimestampError extends Error {}
export class UnknownTimezoneError extends Error {}
```

## Updating Mappings

```bash
npm run update:mapping
```

Runs `scripts/generateMapping.ts` to fetch OPTD CSV and regenerate:

- `src/mapping/timezones.ts`
- `src/mapping/geo.ts`

## Development

```bash
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
npm run update:mapping
```

The development toolchain uses TypeScript 7 for native type-checking. Rolldown, Oxlint, and Oxfmt
provide the Rust-backed build, lint, and formatting layers.

## CI & Release

CI checks pull requests and pushes to `main` on Node 22, 24 and 26. Local development
defaults to Node 24. Publishing uses Node 26.13+ and GitHub OIDC after successful
`main` CI. Configure npm trusted publishing for `elipeF/airport-utils` and
`publish.yml`. No long-lived npm token is required.

### Automated updates

- Dependabot groups npm and GitHub Actions version updates weekly. Enable Dependabot
  security updates separately in GitHub settings for fixes between scheduled runs.
- At 00:00 UTC each day, the mapping workflow regenerates and tests both datasets.
  When data changes, it opens or refreshes `chore/mapping-auto`. GitHub Actions
  reviews the PR only if its commit matches the validated tree and base.
- After successful CI, maintenance checks the PR origin, changed files, reviews and
  commit SHA before squashing. A push to `main` triggers another check after CI.
  Maintenance also runs every four hours and on manual dispatch. Behind dependency
  branches are updated and tested again. Stale data is regenerated on the next daily run.
- A mapping merge uses `chore(mapping)` to trigger a patch release. Routine development
  dependency updates do not trigger a new npm version.

Set the repository secret `BOT_MAINTAINER_TOKEN` to a maintainer token scoped to this
repository with permission to update branches, manage PRs and merge workflow updates.
Allow GitHub Actions to create and approve pull requests. The maintainer account opens
mapping PRs and handles merges so that PR and push CI run. Keep the review identity
separate from the author. A failed check, requested changes or a branch conflict
requires resolution before merging.

## License

The software is available under the [MIT License](./LICENSE).

The bundled airport and timezone mappings are transformed from
[Open Travel Data (OPTD)](https://github.com/opentraveldata/opentraveldata), whose curated and
generated datasets are provided under CC BY. See [NOTICE](./NOTICE) for attribution and
transformation details.
