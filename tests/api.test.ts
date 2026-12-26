import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  createPrimusServer,
  footprintSize,
  mapPosition,
  orbitalPeriodMinutes,
  orbitalSpeedKms,
  visibilityLabel,
  type IssPayload,
} from "../server/api";
import { PrimusService } from "../server/primus";

const FIXED_NOW = 1_767_268_800_000;
let clock = FIXED_NOW;
const now = () => clock;
const HITS = { count: 0 };

let fixture: Server;
let fixtureUrl: string;
let primus: PrimusService;
let api: Server;
let apiUrl: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function shutdown(server: Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function get(pathname: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${apiUrl}${pathname}`, { headers: { accept: "application/json" } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  fixture = createServer((_req, res) => {
    HITS.count += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        name: "iss",
        id: 25544,
        latitude: 12.5,
        longitude: -45.25,
        altitude: 420.5,
        velocity: 27580,
        visibility: "daylight",
        footprint: 4510,
        timestamp: 1767268800,
        daynum: 2461400.7,
        solar_lat: -23.36,
        solar_lon: 98.87,
        units: "kilometers",
      }),
    );
  });
  fixtureUrl = `${await listen(fixture)}/satellites/25544`;
  primus = new PrimusService({ scope: "orbit-test", now });
  api = createPrimusServer({ primus, issUrl: fixtureUrl, now });
  apiUrl = await listen(api);
});

afterAll(async () => {
  await shutdown(api);
  await shutdown(fixture);
  await primus.close();
});

describe("orbit math helpers", () => {
  it("converts ground speed and estimates the orbital period", () => {
    expect(orbitalSpeedKms(27580)).toBeCloseTo(7.66, 2);
    expect(orbitalPeriodMinutes(420.5, 27580)).toBeCloseTo(92.84, 1);
    expect(orbitalPeriodMinutes(0, 27580)).toBe(0);
    expect(orbitalPeriodMinutes(420, 0)).toBe(0);
  });

  it("projects latitude and longitude onto a 2:1 map", () => {
    expect(mapPosition(0, 0)).toEqual({ x: 50, y: 50 });
    expect(mapPosition(-90, -90)).toEqual({ x: 25, y: 100 });
    expect(mapPosition(12.5, -45.25).x).toBeCloseTo(37.43, 1);
    expect(mapPosition(12.5, -45.25).y).toBeCloseTo(43.06, 1);
  });

  it("sizes the ground footprint and labels visibility", () => {
    const size = footprintSize(4510);
    expect(size.width).toBeCloseTo(11.25, 1);
    expect(size.height).toBeCloseTo(11.25, 1);
    expect(visibilityLabel("daylight")).toBe("Sunlit");
    expect(visibilityLabel("eclipsed")).toBe("In Earth's shadow");
    expect(visibilityLabel("weird")).toBe("Unknown");
  });
});

describe("GET /api/primus/iss", () => {
  it("returns attested telemetry with derived map data", async () => {
    HITS.count = 0;
    const res = await get("/api/primus/iss");
    expect(res.status).toBe(200);
    const body = res.body as IssPayload & {
      attestation: { data: string; signatures: string[]; request: { url: string }; timestamp: number };
      verification: { valid: boolean; signer: string | null; signerKind: string };
    };
    expect(body.ok).toBe(true);
    expect(body.reading).toEqual({
      latitude: 12.5,
      longitude: -45.25,
      altitudeKm: 420.5,
      velocityKph: 27580,
      visibility: "daylight",
      footprintKm: 4510,
      solarLat: -23.36,
      solarLon: 98.87,
      units: "kilometers",
      observedAt: 1767268800,
    });
    expect(body.derived.mapX).toBeCloseTo(37.43, 1);
    expect(body.derived.mapY).toBeCloseTo(43.06, 1);
    expect(body.derived.periodMinutes).toBeCloseTo(92.84, 1);
    expect(body.mode).toBe("local");
    expect(body.verification.valid).toBe(true);
    expect(body.verification.signerKind).toBe("local");
    expect(body.verification.signer).toBe(body.attestorAddress);
    expect(body.attestation.request.url).toBe(fixtureUrl);
    expect(body.attestation.signatures[0]).toMatch(/^0x[0-9a-f]{130}$/i);
    const signed = JSON.parse(body.attestation.data) as Record<string, unknown>;
    expect(signed.latitude).toBe(12.5);
    expect(signed.altitude).toBe(420.5);
    expect(primus.verify(body.attestation as never).valid).toBe(true);
    expect(HITS.count).toBe(1);
  });

  it("serves cached telemetry within the TTL, then re-attests once stale", async () => {
    const first = (await get("/api/primus/iss")).body as IssPayload;
    const cached = (await get("/api/primus/iss")).body as IssPayload;
    expect(JSON.stringify(cached.attestation)).toBe(JSON.stringify(first.attestation));

    clock += 9_000;
    const stale = (await get("/api/primus/iss")).body as IssPayload;
    expect(JSON.stringify(stale.attestation)).not.toBe(JSON.stringify(first.attestation));
    expect(stale.verification).toMatchObject({ valid: true, signerKind: "local" });
    expect(HITS.count).toBe(2);
  });

  it("forces a fresh attestation with fresh=1", async () => {
    HITS.count = 0;
    clock += 100;
    const body = (await get("/api/primus/iss?fresh=1")).body as IssPayload;
    expect(HITS.count).toBe(1);
    expect((body.verification as { valid: boolean }).valid).toBe(true);
  });

  it("rejects non-GET requests and unknown endpoints", async () => {
    const post = await fetch(`${apiUrl}/api/primus/iss`, { method: "POST" });
    expect(post.status).toBe(405);
    const unknown = await get("/api/unknown");
    expect(unknown.status).toBe(404);
    expect((unknown.body as { error: { code: string } }).error.code).toBe("not_found");
  });
});
