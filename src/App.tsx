import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crosshair,
  Eye,
  Gauge,
  Orbit as OrbitIcon,
  RefreshCw,
  Satellite,
  ShieldCheck,
  Sun,
  Timer,
} from "lucide-react";
import {
  ApiError,
  fetchIss,
  fetchPrimusStatus,
  type IssAttestation,
  type PrimusStatus,
} from "./lib/primus";
import {
  footprintSize,
  formatCoord,
  formatNumber,
  formatObservedTime,
  mapPosition,
  orbitInsight,
  styleVars,
  visibilityLabel,
} from "./lib/geo";

const AUTO_REFRESH_MS = 10_000;

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export default function App() {
  const [data, setData] = useState<IssAttestation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<PrimusStatus | null>(null);
  const [auto, setAuto] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    fetchPrimusStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const load = useCallback(async (fresh: boolean, quiet = false) => {
    const ticket = ++requestId.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const next = await fetchIss(fresh);
      if (ticket === requestId.current) setData(next);
    } catch (err) {
      if (ticket === requestId.current) {
        setError(err instanceof ApiError ? err.message : "Could not reach the attestor.");
      }
    } finally {
      if (ticket === requestId.current && !quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(() => void load(true, true), AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [auto, load]);

  const attested = data?.verification?.valid === true;
  const mapVars = data
    ? (() => {
        const footprint = footprintSize(data.reading.footprintKm);
        const sun = mapPosition(data.reading.solarLat, data.reading.solarLon);
        return styleVars({
          "--iss-x": `${data.derived.mapX}%`,
          "--iss-y": `${data.derived.mapY}%`,
          "--fp-w": `${footprint.width}%`,
          "--fp-h": `${footprint.height}%`,
          "--sun-x": `${sun.x}%`,
          "--sun-y": `${sun.y}%`,
        });
      })()
    : undefined;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Satellite size={19} />
          </span>
          <div>
            <h1>Orbit</h1>
            <p>ISS telemetry witness</p>
          </div>
        </div>
        <div className="topbar-right">
          <label className="auto-toggle" title="Re-attest every 10 seconds">
            <input
              type="checkbox"
              checked={auto}
              onChange={(event) => setAuto(event.target.checked)}
            />
            <span>Auto-refresh</span>
          </label>
          <span className="primus-pill" title={status?.fallbackReason ?? "Primus zkTLS"}>
            <ShieldCheck size={14} aria-hidden="true" />
            {status?.networkConfigured && !status.fallbackReason
              ? "Primus Network"
              : "Primus zkTLS · demo attestor"}
          </span>
        </div>
      </header>

      <main className="main">
        <section className="hero">
          <p className="eyebrow">Primus zkTLS · live satellite telemetry</p>
          <h2>Track the station. Trust the numbers.</h2>
          <p className="lede">
            Orbit asks its attestor to fetch the International Space Station&rsquo;s public
            telemetry and sign the exact latitude, longitude, altitude and velocity it reported.
            What you see below is the sealed snapshot — not a screenshot.
          </p>
        </section>

        <section className="panel" aria-live="polite">
          {loading && !data && (
            <div className="state">
              <span className="spinner" aria-hidden="true" />
              <p>Acquiring attested telemetry…</p>
            </div>
          )}

          {error && (
            <div className="state state-error" role="alert">
              <p className="state-title">Telemetry unavailable</p>
              <p className="state-detail">{error}</p>
              <button type="button" className="btn" onClick={() => void load(true)}>
                Try again
              </button>
            </div>
          )}

          {data && !error && (
            <>
              <div className="panel-head">
                <div className="panel-title">
                  <OrbitIcon size={17} aria-hidden="true" />
                  <span>ZARYA · NORAD 25544</span>
                  <span className={`vis-chip ${data.reading.visibility === "daylight" ? "is-sun" : "is-shadow"}`}>
                    {data.reading.visibility === "daylight" ? (
                      <Sun size={12} aria-hidden="true" />
                    ) : (
                      <Eye size={12} aria-hidden="true" />
                    )}
                    {visibilityLabel(data.reading.visibility)}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void load(true)}
                  disabled={loading}
                >
                  <RefreshCw size={14} className={loading ? "spin" : ""} aria-hidden="true" />
                  Re-attest
                </button>
              </div>

              <div className="map-wrap">
                <div className="map" style={mapVars} role="img" aria-label="World map showing the attested ISS position and ground footprint">
                  <div className="map-glow" aria-hidden="true" />
                  <div className="map-sun" aria-hidden="true" title="Subsolar point" />
                  <div className="map-footprint" aria-hidden="true" />
                  <div className="map-iss" aria-hidden="true">
                    <span className="map-iss-dot" />
                    <span className="map-iss-label">ISS</span>
                  </div>
                </div>
                <div className="map-legend">
                  <span><i className="dot dot-iss" /> Attested position</span>
                  <span><i className="dot dot-fp" /> Ground footprint ({formatNumber(data.reading.footprintKm)} km)</span>
                  <span><i className="dot dot-sun" /> Subsolar point</span>
                  <span className="map-coords">
                    {formatCoord(data.reading.latitude, "lat")} · {formatCoord(data.reading.longitude, "lon")}
                  </span>
                </div>
              </div>

              <div className="tile-grid">
                <div className="tile">
                  <Gauge size={16} aria-hidden="true" />
                  <span className="tile-label">Altitude</span>
                  <span className="tile-value">{formatNumber(data.reading.altitudeKm, 1)} km</span>
                </div>
                <div className="tile">
                  <Gauge size={16} aria-hidden="true" />
                  <span className="tile-label">Velocity</span>
                  <span className="tile-value">{formatNumber(data.reading.velocityKph, 0)} km/h</span>
                  <span className="tile-sub">{data.derived.speedKms.toFixed(2)} km/s</span>
                </div>
                <div className="tile">
                  <Timer size={16} aria-hidden="true" />
                  <span className="tile-label">Orbital period</span>
                  <span className="tile-value">{formatNumber(data.derived.periodMinutes, 1)} min</span>
                </div>
                <div className="tile">
                  <Crosshair size={16} aria-hidden="true" />
                  <span className="tile-label">Latitude</span>
                  <span className="tile-value">{formatCoord(data.reading.latitude, "lat")}</span>
                </div>
                <div className="tile">
                  <Crosshair size={16} aria-hidden="true" />
                  <span className="tile-label">Longitude</span>
                  <span className="tile-value">{formatCoord(data.reading.longitude, "lon")}</span>
                </div>
                <div className="tile">
                  <Sun size={16} aria-hidden="true" />
                  <span className="tile-label">Solar declination</span>
                  <span className="tile-value">{formatCoord(data.reading.solarLat, "lat")}</span>
                </div>
              </div>

              <p className="insight">{orbitInsight(data.reading)}</p>

              <div className="proof">
                <div className="proof-head">
                  <span className={`seal${attested ? " is-valid" : ""}`}>
                    <ShieldCheck size={15} aria-hidden="true" />
                    {attested ? "Verified by Primus zkTLS" : "Verification failed"}
                  </span>
                  <span className="mode-tag" title={data.modeLabel}>
                    {data.mode === "primus-network" ? "Primus Network" : "Local demo attestor"}
                  </span>
                </div>
                <dl className="proof-grid">
                  <div>
                    <dt>Attestor</dt>
                    <dd title={data.attestorAddress}>{shortAddress(data.attestorAddress)}</dd>
                  </div>
                  <div>
                    <dt>Attested at</dt>
                    <dd>{new Date(data.attestation.timestamp).toLocaleTimeString()}</dd>
                  </div>
                  <div>
                    <dt>Observed</dt>
                    <dd title={formatObservedTime(data.reading.observedAt)}>
                      {formatObservedTime(data.reading.observedAt).slice(11, 19)} UTC
                    </dd>
                  </div>
                  <div>
                    <dt>Source</dt>
                    <dd title={data.attestation.request.url}>wheretheiss.at</dd>
                  </div>
                </dl>
                <details className="proof-details">
                  <summary>Inspect the signed telemetry</summary>
                  <pre>{JSON.stringify(JSON.parse(data.attestation.data), null, 2)}</pre>
                </details>
              </div>
            </>
          )}
        </section>

        <footer className="footnote">
          <span>Telemetry from wheretheiss.at, sealed server-side by the Primus zkTLS attestor.</span>
          <span>
            Developer: <strong>Hasinur</strong> · X:{" "}
            <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">
              @hasinur1995
            </a>{" "}
            · GitHub:{" "}
            <a href="https://github.com/hrk1415" target="_blank" rel="noreferrer noopener">
              github.com/hrk1415
            </a>
            {data ? ` · Cached ${new Date(data.cachedAt).toLocaleTimeString()}` : ""}
          </span>
        </footer>
      </main>
    </div>
  );
}
