/** Client-side access to Orbit's Primus zkTLS API. */

export interface PrimusStatus {
  scope: string;
  networkConfigured: boolean;
  strict: boolean;
  algoMode: "auto" | "native" | "wasm";
  localAttestorAddress: string;
  padoAddress: string;
  padoTestAddress: string;
  fallbackReason: string | null;
}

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

export interface IssAttestation {
  ok: true;
  reading: IssReading;
  derived: IssDerived;
  attestation: {
    data: string;
    timestamp: number;
    signatures: string[];
    request: { url: string; method: string };
    additionParams: string;
  };
  verification: { valid: boolean; signer?: string | null };
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(pathname: string): Promise<T> {
  const response = await fetch(pathname, { headers: { Accept: "application/json" } });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // handled below
  }
  if (!response.ok) {
    const record = (body && typeof body === "object" ? body : {}) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      response.status,
      record.error?.code ?? "request_failed",
      record.error?.message ?? `Request failed with HTTP ${response.status}`,
    );
  }
  return body as T;
}

export function fetchPrimusStatus(): Promise<PrimusStatus> {
  return requestJson<PrimusStatus>("/api/primus/status");
}

export function fetchIss(fresh = false): Promise<IssAttestation> {
  return requestJson<IssAttestation>(`/api/primus/iss${fresh ? "?fresh=1" : ""}`);
}
