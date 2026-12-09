# AiStory Agent Guide

## Auth and ownership

- Middleware permits guest-capable routes; each handler must independently resolve the actor or authenticate and return explicit 401/403 errors.
- Scope account records by `ownerEmail` and guest records by `guestId` through `lib/guest.ts`; never trust client-supplied ownership fields.
- Google sign-in registers verified emails as non-admin trial accounts. Preserve the local/test override in `lib/authSessionOverride.ts`.
- `/api/settings` is admin-only. `/api/user/settings` may update only the current account's generation preferences and API keys.
- Saved keys may be returned only by owner-scoped account settings or admin-only global settings. Guest settings return configured flags. Never expose credentials in logs, errors, or public responses.

## Guest and public behavior

- `isPublic` defaults to false. Only admins may publish their own templates; public cards expose no private fields. Starting a public template creates a private copy and book.
- Coordinate guest mutations, sign-in claims, and cleanup through workspace state and MongoDB transactions. Preserve pending draft saves via `aistory:before-signin`.
- Personal provider keys bypass trial consumption only for the corresponding provider. Trial, expiry, and IP limits live in `lib/guestLimits.ts`.
- Guest deployment prerequisites and cleanup commands are documented in `README.md`.

## Book mutations

- Use narrow subresource routes and update only the fields or embedded arrays they own.
- Validate payloads with `lib/bookMutationValidation.ts` and include the resolved actor ownership filter in atomic queries.

## Prompts, AI, and TTS

- Keep prompt placeholders backward compatible, including mixed casing such as `{background}`, `{currentChapter}`, `{Narrator}`, and `{TextboxInput}`. Preserve `narration2` user-input behavior.
- `/api/ai` returns plain-text chunks when `stream: true` and `{ content }` JSON otherwise. Use `streamAiRequest()` to handle split error sentinels and envelopes from `lib/streamProtocol.ts`.
- `/api/ai/tts` returns raw audio bytes. Use `lib/ttsAudioClient.ts` and preserve MIME handling and cache invalidation in `lib/ttsIndexedDb.ts`/`lib/ttsConfig.ts`.
- Use `lib/apiError.ts` for route error envelopes and validate request bodies before side effects.
- Resolve generation credentials through `getActorGenerationSettings()`; account fallback uses `getUserSettingWithFallback()` and the `keyvalues.defaultValue` document.
- Synchronize provider or generation-feature changes across types, schemas, defaults, validators, settings routes/UI, and AI endpoint wiring.

## Working conventions

- Use the `@/*` alias. Read both a route and its caller before changing a request/response contract.
- Use `FetcherProvider` for JSON APIs and local `fetch` for streams or binary responses.
- Treat null, undefined, empty, and whitespace-only config strings as unset unless the field explicitly differs. Use normalization helpers in `utils/_util.ts`.
- Keep changes to `app/book/[bookId]/page.tsx` focused and extract substantial new logic.

## Validation

Do not add tests for the sake of code coverage. Add a test only when the logic is sufficiently complex that the test adds meaningful value, such as catching subtle edge cases, interactions, concurrency issues, or regressions. Avoid tests that merely restate obvious implementation details, constants, trivial getters/setters, or straightforward pass-through logic.

Run the narrowest relevant checks, then broaden for cross-cutting changes:

- `npm test` for utility, validation, stream, endpoint, or client logic; add/update tests only when they meet the value threshold above.
- `npm run lint` for code changes.
- `npm run build` for routes, auth, middleware, app-router boundaries, or shared contracts.
