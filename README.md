# AiStory

AiStory creates stories from prompt templates, streams narration, groups segments into chapters, and generates cached audio. Text generation supports Together AI, OpenAI, and Refuseless; speech uses Together AI or OpenAI.

Built with Next.js App Router, React, TypeScript, MongoDB/Mongoose, and NextAuth with Google sign-in. See `package.json` for dependencies and versions and [AGENTS.md](AGENTS.md) for development constraints.

## Getting started

```bash
npm install
cp .env.example .env.local
```

Configure `.env.local`:

- `MONGO_URI` and `MONGO_DB_NAME` for MongoDB.
- `AUTH_SECRET`, `GOOGLE_SSO_CLIENT_ID`, and `GOOGLE_SSO_CLIENT_SECRET` for authentication. Replace the example auth secret and remove `AUTH_SESSION_OVERRIDE` when using Google sign-in.
- `GCS_PROJECT_ID`, `GCS_CREDENTIALS` (JSON credentials), and `GCS_BUCKET_NAME` for template images and released audio.

```bash
npm run dev
```

For social sharing, the preview image uses the Vercel production domain by default. On other hosts or to use a custom domain, set `SITE_URL` to the public origin (for example, `https://stories.example.com`) before building.

Open http://localhost:7002. Provider keys and default model selections are stored in settings, with per-account overrides. Use **Save & test** to verify a selection; guests can configure keys under **Use your own API key**.

```bash
npm test
npm run lint
npm run build
npm start
```

## Guest workspaces

Guest work expires after seven days and is claimed transactionally after Google sign-in. Guests and new accounts have app-funded generation trials; adding a personal key bypasses the trial only for that provider. Limits are defined in `lib/guestLimits.ts`.

Before enabling production guest creation with `GUEST_WRITES_ENABLED=true`:

- Use transaction-capable MongoDB.
- Configure `GUEST_KEY_ENCRYPTION_SECRET`, `CRON_SECRET`, and a trusted `TRUSTED_CLIENT_IP_HEADER`.
- Provision indexes with `node scripts/setup-guest-indexes.mjs`.
- Schedule `npm run cleanup:guests` hourly externally; no Vercel cron job is configured.

## Release storage

Template images and released audio share `GCS_BUCKET_NAME`. Run `npm run setup:releases` to provision release indexes and `npm run cleanup:releases` to remove expired abandoned or superseded audio.
