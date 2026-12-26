# Orbit

A live ISS telemetry witness. Orbit asks its server-side **Primus zkTLS** attestor to fetch the International Space Station's public position from `wheretheiss.at` and signs the exact latitude, longitude, altitude, velocity, footprint and solar position it read. The UI plots the attested position and ground footprint on a 2:1 world map, derives orbital speed and period, and shows the proof so the snapshot can be re-verified later.

Local demo attestor works out of the box (no keys). Real Primus Network mode activates when `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` are configured.

## Run it

```bash
npm install
npm run dev        # http://localhost:5185 (Vite + /api mounted)
```

```bash
npm test           # 7 unit tests (orbital/map helpers + API handler)
npm run build      # tsc --noEmit && vite build -> dist/
npm start          # tsx server/serve.ts: built dist + API on :5185 (override with PORT)
npm run preview    # Vite preview of dist on :5185
```

## How it works

- **Upstream request**: `GET https://api.wheretheiss.at/v1/satellites/25544` (NORAD id 25544).
- **Telemetry**: latitude, longitude, altitude (km), velocity (km/h), visibility (`daylight` / `eclipsed`), footprint diameter (km), solar latitude/longitude, units and observation timestamp.
- **Cache**: attested snapshots are cached for 8 seconds. The **Re-attest** button and the optional **Auto-refresh** toggle (re-attests every 10 s while enabled) send `?fresh=1`.
- **Derived values** (`server/api.ts` → `deriveIss`, plus `src/lib/geo.ts` for display):
  - speed in km/s (`velocityKph / 3600`);
  - orbital period in minutes from `2π·(6371 km + altitude) / velocity`;
  - equirectangular map percentages (`x` from longitude, `y` from latitude) for the ISS marker;
  - ground-footprint ellipse size as percentages of a 2:1 world map;
  - visibility label and a short orbital insight line.
- **Map legend**: attested ISS position, ground footprint diameter, subsolar point and formatted coordinates. The animated marker/ellipse/sun use CSS custom properties (`--iss-x`, `--iss-y`, `--fp-w`, `--fp-h`, `--sun-x`, `--sun-y`) with reduced-motion support.
- **Proof panel**: attestor address, attested-at time, observed UTC time, source and the decoded signed JSON fields.

## Primus zkTLS

| Endpoint | Purpose |
| --- | --- |
| `GET /api/primus/status` | Attestor scope, configured mode, strict flag, PADO addresses, fallback reason. |
| `GET /api/primus/iss?fresh=1` | Attested ISS telemetry snapshot. |

**Signed fields** (JSONPath resolves against the `wheretheiss.at` response): `latitude`, `longitude`, `altitude`, `velocity`, `visibility`, `footprint`, `timestamp`, `solar_lat`, `solar_lon`, `units` (`$.latitude` … `$.units`). Conditions: `latitude != ""` and `altitude > 0`. `additionParams`: `{ app: "orbit", purpose: "iss-telemetry" }`.

**Response shape**: `{ ok, reading: { latitude, longitude, altitudeKm, velocityKph, visibility, footprintKm, solarLat, solarLon, units, observedAt }, derived: { speedKms, periodMinutes, mapX, mapY }, attestation, verification, mode, modeLabel, attestorAddress, fallbackReason, cachedAt }`. Upstream missing → `404 upstream_not_found`; other upstream/attestation failures → `502` with the attestor error code.

### Attestor modes

| Mode | When | Signer |
| --- | --- | --- |
| `local` | Default — no Primus credentials | Deterministic demo key derived from `keccak256("primus-local-demo-attestor:v1:orbit")`; performs the real HTTPS fetch, JSONPath extraction and verification. |
| `primus-network` | `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` set | Real `@primuslabs/zktls-core-sdk`; signed by the PADO attestor address. |

Environment variables read by `createPrimusServiceFromEnv("orbit")`:

| Variable | Meaning |
| --- | --- |
| `PRIMUS_APP_ID`, `PRIMUS_APP_SECRET` | Primus Network credentials; both required for network mode. |
| `PRIMUS_STRICT=1` | Disable fallback to the local attestor (network errors become HTTP 502). |
| `PRIMUS_ALGO_MODE` | `wasm` (default), `native` or `auto` for the SDK prover. |
| `PRIMUS_TIMEOUT_MS` | Attestation timeout in milliseconds (SDK default otherwise). |
| `PRIMUS_LOCAL_PRIVATE_KEY` | Optional EVM key for the local demo attestor (hex, with or without `0x`). |

Both modes use the same verification path (`verification.valid`, `signer`, `signerKind`); the UI always states which attestor signed the snapshot.

## Project layout

```
server/
  primus.ts      Primus-format core: local + network attestors, ECDSA signing, verification
  api.ts         /api/primus/* handler (wheretheiss.at attestation, orbital helpers, cache)
  serve.ts       production server: dist/ + API on PORT (default 5185)
src/
  lib/primus.ts  typed client for /api/primus/status and /api/primus/iss
  lib/geo.ts     formatting, visibility labels, orbital insight, CSS-var helper
  App.tsx        map, telemetry tiles, auto-refresh toggle, proof panel
  styles.css     deep-space navy / cyan aesthetic with animated map
tests/
  api.test.ts    helper tests (speed, period, map position, footprint) + handler tests
```

Telemetry source: [wheretheiss.at](https://wheretheiss.at/) public ISS API (no key required). No client-side persistence.
