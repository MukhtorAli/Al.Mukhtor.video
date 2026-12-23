/**
 * Provider boundary for a future video model integration.
 *
 * No provider is selected and no API key is required by this scaffold.
 * Implement submitGeneration() for the chosen provider only after its
 * pricing, terms, API contract, and credentials have been approved.
 */
export async function submitGeneration(_request) {
  const error = new Error("VIDEO_PROVIDER_NOT_CONFIGURED");
  error.code = "VIDEO_PROVIDER_NOT_CONFIGURED";
  throw error;
}
