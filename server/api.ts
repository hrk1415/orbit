/** Pure Node.js HTTP handler for Orbit's Primus zkTLS API. Mounted on `/api`.
 *
 * Endpoints:
 *   GET /api/primus/status          -> attestor mode & configuration
 *   GET /api/primus/iss?fresh=1     -> attested ISS telemetry snapshot
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AttestorError,
  createPrimusServiceFromEnv,
  PrimusService,
  type AttestOutcome,
} from "./primus";
import { buildOnchainCalldata } from "./onchain";

export const ISS_URL = "https://api.wheretheiss.at/v1/satellites/25544";
export const CACHE_TTL_MS = 8_000;
export const EARTH_RADIUS_KM = 6371;

export interface IssReading {
  latitude: number;
  longitude: number;
  altitudeKm: number;
  velocityKph: number;
  visibility: string;
  footprintKm: number;
  solarLat: number;
  solarLon: number;
  units: string;
  observedAt: number;
}

export interface IssDerived {
  speedKms: number;
  periodMinutes: number;
  mapX: number;
  mapY: number;
}

export function orbitalSpeedKms(velocityKph: number): number {
  return velocityKph / 3600;
}

/** Minutes for one full orbit from altitude and ground speed. */
export function orbitalPeriodMinutes(altitudeKm: number, velocityKph: number): number {
  if (altitudeKm <= 0 || velocityKph <= 0) return 0;
  const circumferenceKm = 2 * Math.PI * (EARTH_RADIUS_KM + altitudeKm);
  return (circumferenceKm / velocityKph) * 60;
}

/** Equirectangular map position as percentages of a 2:1 world map. */
export function mapPosition(latitude: number, longitude: number): { x: number; y: number } {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const lat = clamp(latitude, -90, 90);
  const lon = ((((longitude + 180) % 360) + 360) % 360) - 180;
  return {
    x: ((lon + 180) / 360) * 100,
    y: ((90 - lat) / 180) * 100,
  };
}

/** Ground footprint as percentages of a 2:1 world map (width, height). */
export function footprintSize(footprintKm: number): { width: number; height: number } {
  const radius = Math.max(0, footprintKm) / 2;
  return {
    width: (radius / 40075) * 200,
    height: (radius / 20037) * 100,
  };
}

export function visibilityLabel(visibility: string): string {
  if (visibility === "daylight") return "Sunlit";
  if (visibility === "eclipsed") return "In Earth's shadow";
  return "Unknown";
}

export function deriveIss(reading: IssReading): IssDerived {
  const position = mapPosition(reading.latitude, reading.longitude);
  return {
    speedKms: orbitalSpeedKms(reading.velocityKph),
    periodMinutes: orbitalPeriodMinutes(reading.altitudeKm, reading.velocityKph),
    mapX: position.x,
    mapY: position.y,
  };
}

export interface IssPayload {
  ok: true;
  reading: IssReading;
  derived: IssDerived;
  attestation: unknown;
  verification: unknown;
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

export interface PrimusApiHandlerOptions {
  primus?: PrimusService;
  /** Override the upstream URL (tests point this at a loopback fixture). */
  issUrl?: string;
  now?: () => number;
  ttlMs?: number;
}

export interface PrimusApiHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(payload, "utf8")),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function createPrimusApiHandler(options: PrimusApiHandlerOptions = {}): PrimusApiHandler {
  const primus = options.primus ?? createPrimusServiceFromEnv("orbit");
  const issUrl = options.issUrl ?? ISS_URL;
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS;
  let cached: { expiresAt: number; payload: IssPayload } | null = null;

  async function buildIss(fresh: boolean): Promise<IssPayload> {
    if (!fresh && cached && cached.expiresAt > now()) return cached.payload;

    const outcome: AttestOutcome = await primus.attest({
      request: { url: issUrl, method: "GET", headers: { accept: "application/json" } },
      resolves: [
        { keyName: "latitude", parseType: "json", parsePath: "$.latitude" },
        { keyName: "longitude", parseType: "json", parsePath: "$.longitude" },
        { keyName: "altitude", parseType: "json", parsePath: "$.altitude" },
        { keyName: "velocity", parseType: "json", parsePath: "$.velocity" },
        { keyName: "visibility", parseType: "json", parsePath: "$.visibility" },
        { keyName: "footprint", parseType: "json", parsePath: "$.footprint" },
        { keyName: "timestamp", parseType: "json", parsePath: "$.timestamp" },
        { keyName: "solar_lat", parseType: "json", parsePath: "$.solar_lat" },
        { keyName: "solar_lon", parseType: "json", parsePath: "$.solar_lon" },
        { keyName: "units", parseType: "json", parsePath: "$.units" },
      ],
      conditions: [
        [{ field: "latitude", op: "!=", value: "" }],
        [{ field: "altitude", op: ">", value: "0" }],
      ],
      recipient: "0x00000000000000000000000000000000000000aa",
      additionParams: { app: "orbit", purpose: "iss-telemetry" },
    });

    const parsed = (() => {
      try {
        return JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
      } catch {
        return {} as Record<string, unknown>;
      }
    })();

    const reading: IssReading = {
      latitude: Number(parsed.latitude ?? 0),
      longitude: Number(parsed.longitude ?? 0),
      altitudeKm: Number(parsed.altitude ?? 0),
      velocityKph: Number(parsed.velocity ?? 0),
      visibility: String(parsed.visibility ?? "unknown"),
      footprintKm: Number(parsed.footprint ?? 0),
      solarLat: Number(parsed.solar_lat ?? 0),
      solarLon: Number(parsed.solar_lon ?? 0),
      units: String(parsed.units ?? "kilometers"),
      observedAt: Number(parsed.timestamp ?? 0),
    };

    const payload: IssPayload = {
      ok: true,
      reading,
      derived: deriveIss(reading),
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      cachedAt: new Date(now()).toISOString(),
    };
    cached = { expiresAt: now() + ttlMs, payload };
    return payload;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/api/primus/status") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      sendJson(res, 200, primus.status());
      return;
    }

    if (pathname === "/api/primus/iss") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      try {
        const fresh = url.searchParams.get("fresh") === "1";
        sendJson(res, 200, await buildIss(fresh));
      } catch (error) {
        const status = error instanceof AttestorError && error.code === "upstream_not_found" ? 404 : 502;
        sendJson(res, status, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "The ISS attestation could not be created.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/onchain-calldata") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      try {
        const fresh = url.searchParams.get("fresh") === "1";
        const issPayload = await buildIss(fresh);
        const onchain = buildOnchainCalldata(
          issPayload.attestation as AttestOutcome["attestation"],
          "OrbitTelemetryLogger",
          "contracts/OrbitTelemetryLogger.sol",
        );
        sendJson(res, 200, { ok: true, reading: issPayload.reading, onchain });
      } catch (error) {
        const status = error instanceof AttestorError && error.code === "upstream_not_found" ? 404 : 502;
        sendJson(res, status, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not encode telemetry calldata.",
          },
        });
      }
      return;
    }

    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Primus API endpoint." } });
  }

  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    },
  });
}

export function createPrimusServer(options: PrimusApiHandlerOptions = {}): ReturnType<typeof createServer> {
  const handle = createPrimusApiHandler(options);
  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal_error", message: "Internal server error." } }));
      }
    });
  });
}
