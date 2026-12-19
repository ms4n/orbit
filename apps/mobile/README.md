# Orbit Mobile (Expo)

Native iOS and Android client for Orbit built with Expo SDK 55, Expo Router, React Query, and `@orbit/shared`.

## Features
- **Orbit 2.0 Dock:** Floating 3-tab dock (**Board**, **My Work**, **Projects**) + round **Voice Orb**.
- **Reports & Triage:** Team-scoped board, filters, 2-column project cards, report detail with status/priority/target/needs-info/visibility controls, Markdown page tabs, AI Tidy (`compose`), voice dictation (`transcribe`), S3 screenshot uploads, timeline, and per-tab comments.
- **Personal Task OS:** My Work, Today, Inbox, Upcoming, Waiting, Completed, Trash, personal task lists, Quick Capture with `@orbit/shared` syntax parsing, task Markdown tabs, AI category sorting, and offline mutation queue.
- **Voice Orb & AI Assistant:** Context-aware assistant (knows the open report, project, or team), native audio recording (`/api/v1/assistant/voice`), typed commands with image attachments (`/api/v1/assistant/command`), clickable action chips, and one-tap Undo.
- **Native Auth:** PKCE Google OAuth via `ASWebAuthenticationSession` / Chrome Custom Tabs returning to `orbit://auth/callback`, storing the signed `X-Orbit-Session` token in `expo-secure-store` (with multi-account switching and local `DEV_BYPASS_AUTH` support).

## Local Development

From the Orbit repo root:

```bash
pnpm install
pnpm dev:mobile
```

- Point to `https://orbit.liwip.com` by default (or tap **Change** on the Sign-In screen to point at your local worker, e.g. `http://192.168.x.x:8787`).
- When running against a local worker with `DEV_BYPASS_AUTH=true`, a **Local Dev Sign-In** button appears on the Sign-In screen.

## Building for iOS & Android (EAS)

```bash
cd apps/mobile
npx eas-cli login
npx eas-cli build --profile development --platform all
npx eas-cli build --profile preview --platform all
npx eas-cli build --profile production --platform all
```

Note: Deploy the updated `apps/worker` (`feat/expo-mobile-app`) to `https://orbit.liwip.com` before signing in against production so `/auth/mobile` and `X-Orbit-Session` are active.
