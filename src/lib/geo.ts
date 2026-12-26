import type { CSSProperties } from "react";
import type { IssReading } from "./primus";

/** Ground footprint as percentages of a 2:1 world map (width, height). */
export function footprintSize(footprintKm: number): { width: number; height: number } {
  const radius = Math.max(0, footprintKm) / 2;
  return {
    width: (radius / 40075) * 200,
    height: (radius / 20037) * 100,
  };
}

export function mapPosition(latitude: number, longitude: number): { x: number; y: number } {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const lat = clamp(latitude, -90, 90);
  const lon = ((((longitude + 180) % 360) + 360) % 360) - 180;
  return {
    x: ((lon + 180) / 360) * 100,
    y: ((90 - lat) / 180) * 100,
  };
}

export function visibilityLabel(visibility: string): string {
  if (visibility === "daylight") return "Sunlit";
  if (visibility === "eclipsed") return "In Earth's shadow";
  return "Unknown";
}

export function formatCoord(value: number, axis: "lat" | "lon"): string {
  const hemisphere =
    axis === "lat" ? (value >= 0 ? "N" : "S") : value >= 0 ? "E" : "W";
  return `${Math.abs(value).toFixed(2)}° ${hemisphere}`;
}

export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatObservedTime(unixSeconds: number): string {
  if (!unixSeconds) return "—";
  return new Date(unixSeconds * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

/** Short orbital insight derived from the attested telemetry. */
export function orbitInsight(reading: IssReading): string {
  const sunlit = reading.visibility === "daylight";
  const speedKms = reading.velocityKph / 3600;
  return `The station is ${sunlit ? "in sunlight" : "crossing Earth's shadow"}, racing at ${speedKms.toFixed(
    2,
  )} km/s — roughly one lap of the planet every ${(reading.altitudeKm > 0 && reading.velocityKph > 0
    ? (2 * Math.PI * (6371 + reading.altitudeKm)) / reading.velocityKph
    : 0
  ).toFixed(0)} minutes in the model.`;
}

export function styleVars(vars: Record<string, string | number>): CSSProperties {
  const style: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(vars)) style[key] = value;
  return style as unknown as CSSProperties;
}
