# Video provider decision — 23 December 2026

## Decision

**Runway Dev Gen-4.5 is the selected initial provider/model.** The owner approved a maximum provider spend of $10 per rolling 30-day window. No API credential has been supplied or configured, so the API must continue returning `503 VIDEO_PROVIDER_NOT_CONFIGURED` rather than pretending to generate a video.

## Official pricing snapshot

Prices below are public list prices found on provider pages on 23 December 2026. They can change, depend on model/settings, and may exclude taxes or currency conversion.

| Platform | Example public video rate | Billing model | Project fit |
|---|---:|---|---|
| Runway Dev | Gen-4.5: $0.12/second; Gemini Omni 1.2 Flash: $0.07/second at 720p on its pricing page | Prepaid credits; 1 credit = $0.01; pay as you go, no subscription | Strong candidate for one API integration and several model choices, but not zero-cost |
| fal | H3 Max Turbo: $0.04/second; H3 Max: $0.08/second | Prepaid credits, usage-based | Lower entry example price, but still paid usage |
| fal | Kling v2.6: $0.14/second; Veo 3.1 Fast: $0.15/second | Usage-based | More model choices, costs vary substantially |

Sources:
- Runway Dev pricing: https://dev.runwayml.com/pricing
- Runway Dev API pricing guide: https://docs.dev.runwayml.com/guides/pricing/
- fal pricing: https://fal.ai/pricing
- fal pricing/billing documentation: https://fal.ai/docs/documentation/model-apis/pricing

## Recommendation

Use **Runway Dev Gen-4.5** for the first integration: the server pins this model and its published $0.12/second price. The $10 rolling 30-day owner budget is a hard project ceiling; it is not customer pricing or permission to exceed the cap.

A 5-second Gen-4.5 clip is estimated at $0.60 and a 10-second clip at $1.20 before taxes or any additional charges. The server allows only 5- or 10-second requests and pins the model/rate rather than accepting client-selected prices. The estimate must be rechecked against the provider before paid use.

## Integration requirements

1. Keep the provider API key only in server environment configuration; never expose it in browser code or commit it to GitHub.
2. Add a provider adapter with explicit model allowlist and request timeout.
3. Estimate and display cost before submission; reject requests above a configured per-job limit.
4. Persist provider job ID and normalized status; poll/webhook until terminal state.
5. Store output in private object storage and issue time-limited download URLs.
6. Add rate limits, per-user quotas, audit events, retry rules and idempotency before public deployment.
7. Test provider errors, timeouts, moderation failures, duplicate submissions and successful completion using mocked HTTP responses before live credentials are used.

## Current verified state

- Runway Dev Gen-4.5 is selected in server code; no other model can be selected by a request.
- No API key has been configured.
- No paid generation has been made.
- The backend deliberately returns `VIDEO_PROVIDER_NOT_CONFIGURED`.
- This repository is a development scaffold, not a deployed video-generation service.
