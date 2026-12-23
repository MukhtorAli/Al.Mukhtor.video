const ALLOWED_RATIOS = new Set(["16:9", "9:16", "1:1"]);
const ALLOWED_DURATIONS = new Set([5, 10]);
const ALLOWED_STYLES = new Set(["cinematic", "realistic", "anime", "3d", "commercial"]);
const ALLOWED_QUALITIES = new Set(["standard", "high"]);

export function validateGeneration(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (prompt.length < 3 || prompt.length > 1200) {
    return { ok: false, error: "Prompt must contain between 3 and 1200 characters." };
  }

  const aspectRatio = input.aspect_ratio ?? "16:9";
  if (!ALLOWED_RATIOS.has(aspectRatio)) {
    return { ok: false, error: "Unsupported aspect_ratio." };
  }

  const durationSeconds = input.duration_seconds ?? 5;
  if (!ALLOWED_DURATIONS.has(durationSeconds)) {
    return { ok: false, error: "duration_seconds must be 5 or 10." };
  }

  const style = input.style ?? "cinematic";
  if (!ALLOWED_STYLES.has(style)) {
    return { ok: false, error: "Unsupported style." };
  }

  const quality = input.quality ?? "standard";
  if (!ALLOWED_QUALITIES.has(quality)) {
    return { ok: false, error: "Unsupported quality." };
  }

  return {
    ok: true,
    value: {
      prompt,
      aspect_ratio: aspectRatio,
      duration_seconds: durationSeconds,
      style,
      quality
    }
  };
}
