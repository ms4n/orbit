# Orbit Reports API

Create and maintain bug reports and feature requests in Orbit from your own services and AI agents.

- Base URL: `https://orbit.liwip.com/api/v1/reports`
- Auth: `Authorization: Bearer <service key>`
- Machine-readable spec: [`/api/v1/reports/openapi.json`](https://orbit.liwip.com/api/v1/reports/openapi.json) (OpenAPI 3.1)
- How to write good reports: [`/docs/reports-writing-guide.md`](https://orbit.liwip.com/docs/reports-writing-guide.md)
- Index for AI agents: [`/llms.txt`](https://orbit.liwip.com/llms.txt)

## Contents

1. [Overview](#overview)
2. [Getting a service key](#getting-a-service-key)
3. [Conventions](#conventions)
4. [Endpoints](#endpoints)
5. [Visibility: what is public](#visibility-what-is-public)
6. [Webhooks](#webhooks)
7. [MCP alternative](#mcp-alternative)
8. [Recipes](#recipes)

## Overview

Orbit keeps one shared board of **reports**, seen by everyone who can sign in to Orbit. A report is either a **bug** (`"type": "bug"`) or a **feature request** (`"type": "feature"`).

| Concept | What it is |
| --- | --- |
| Stage (`status`) | `new`, `in_progress` or `done`. Each change is recorded on the report's `timeline`. |
| Number | A running number shown as `#42`. Never reused, even after a delete. |
| Projects | What the report is about (for example "Storefront"). Optional; a report can have several, the first being its primary one. A project marked public feeds **In the Works**, the public board. |
| Teams | Groups of people who handle reports (for example "Design"). Optional, any number per report, independent of projects. Never public. |
| Owners | Orbit users (by email) responsible for it. Pick them from `GET /users`. |
| Priority | `low`, `medium`, `high`, `urgent`, or `null`. |
| Body (Overview) | The main markdown text, shown as the **Overview** tab. |
| Tabs (`pages`) | Extra markdown tabs after the Overview: "Acceptance criteria", "Fix notes", "Proof" and so on. One tab can be pinned as the readme (opened first). |
| Reporter, source | Free text: who reported it and which tool filed it. Never shown publicly. |

## Getting a service key

1. In Orbit, open **Settings > Reports**.
2. Under **API key for your service**, type a name for the key (for example "Storefront crash handler") and click **Generate**.
3. Copy the key (`orb_...`) right away. It is shown once and only its hash is stored.

The key gets exactly two scopes:

| Scope | Allows |
| --- | --- |
| `reports:read` | `GET` and `HEAD` requests |
| `reports:write` | `POST`, `PATCH` and `DELETE` requests |

Write does not imply read. A reports key cannot read or change anyone's tasks.

Keep it secret: put it in your secret manager or environment, never in client-side code, a repository, a log line or a report body. Everything the key creates is credited to `api:<key name>` (in `createdBy` and the webhook `actor`).

To rotate a key, generate a new one, deploy it, then revoke the old one in **Settings > MCP & Tokens**. A revoked key (or a key whose Orbit account loses access) gets `401` at once.

## Conventions

### Requests

- Send JSON with `Content-Type: application/json`. Without that header the body is ignored and you get `400 type: Required; title: Required`.
- Unknown fields are ignored silently, so check spelling: `pinnedPage` on create, `pinnedPageId` on update.
- In `PATCH` requests only the fields you send change. `null` clears a nullable field (`priority`, `reporter`, `pinnedPageId`); `project: null` removes the primary project (see [Update a report](#update-a-report)). Lists (`projects`, `teams`, `owners`) are replaced whole.

### IDs and numbers

Anywhere a path says `{ref}` you can pass either the report's `id` (a UUID) or its number: `/api/v1/reports/42`. To pass `#42` literally, URL-encode the hash: `/api/v1/reports/%2342`. Prefer the plain number.

Tabs (`{pageId}`) take the tab's `id` or its exact title in any case, URL-encoded: `/api/v1/reports/42/pages/Fix%20notes`.

Projects and teams in request bodies (`project`, `projects`, `teams`) and filters take the `id` or the exact name in any case. Project and team paths (`/projects/{id}`, `/teams/{id}`) take the id only.

### Timestamps

All times are ISO-8601 in UTC, for example `2026-12-15T09:30:00.000Z`. The Orbit app shows them in IST; the API never does.

### Idempotency and safe retries

The server supports an `X-Idempotency-Key` header on `POST`, `PATCH` and `DELETE`: the first successful (2xx) answer is stored under the key, and a repeat request with the same key gets that stored answer back, with `X-Idempotency-Replayed: true`, instead of running again.

Keys are per caller: each API key has its own, apart from the account's other API keys and its signed-in browser sessions, so two callers using the same key never see each other's answers. Keys are kept, so use a fresh random value (a UUID) for each logical change and reuse it only when retrying that same change. A key replays only for the same method and path: sending it again with a different request answers `409` (`This X-Idempotency-Key was already used for a different request.`) and does nothing. Replays answer with the stored status and body; only 2xx answers are stored, so a request that failed with `4xx` or `5xx` runs again on retry.

| Request | Safe to retry? | What to do |
| --- | --- | --- |
| `GET` | Yes | Retry with backoff. |
| `PATCH` | Yes | Setting the same fields twice gives the same result. Send a key anyway. |
| `DELETE` | Yes | A repeat answers `404` (or the stored `204` with a key), which you can treat as done. |
| `POST /` (create) | Yes, with a key | Always send `X-Idempotency-Key` on create, and reuse it on every retry of that create. |
| `POST /{ref}/pages` | Yes, with a key | Same: one key per new tab, reused on retries. |

Two retries sent at exactly the same moment can both run, so retry after a timeout or error, not in parallel.

Retry only network errors and `5xx`. Never retry a `4xx` without changing the request.

### Errors

Every error is JSON with one readable line:

```json
{ "error": "title: String must contain at least 1 character(s); owners.0: Invalid email" }
```

Validation errors list each problem as `field: problem`, joined with `; `. Messages name the valid choices where they can (unknown project, team, owner or tab title), so an AI caller can fix its request and retry.

| Status | Meaning |
| --- | --- |
| `200` | OK. |
| `201` | Created. |
| `204` | Deleted (no body). |
| `400` | Invalid body or filter (including a body that isn't valid JSON); unknown project, team, owner or tab title; bad base64. |
| `401` | Missing, invalid or revoked key. |
| `403` | The key lacks the scope, or the action is reserved for a signed-in person or the owner (see [Visibility](#visibility-what-is-public)). |
| `404` | No such report, tab, project, team or file. |
| `409` | A project or team with that name already exists, or the `X-Idempotency-Key` was already used for a different request. |
| `413` | Request body or file too large. |
| `415` | File type not allowed, or its bytes don't match the declared type. |
| `501` | File uploads are not configured on this server. |
| `500` | Unexpected error. Safe to retry with the same idempotency key. |

### Limits

| What | Limit |
| --- | --- |
| Request body (JSON) | 256 KB by default |
| `title` | 1 to 300 characters |
| `body` (Overview) | 100,000 characters |
| Tab `title` | 1 to 60 characters; unique per report (case-insensitive) when created with the report |
| Tab `body` | 100,000 characters |
| Tabs in one create | 10 |
| `owners` | 20 emails |
| `reporter` | 120 characters |
| `source` | 40 characters |
| `project` (reference) | 120 characters; project and team names are up to 80 |
| `projects`, `teams` | 20 references each |
| Team `members` | 100 emails |
| Uploaded file | 10 MB; PNG, JPEG, GIF, WebP or PDF |

The character limits are per field; the whole request must still fit in the body limit. A create with many long tabs can reach 256 KB before any field limit, so put very long logs in a file or trim them.

### Rate limits

Orbit does not enforce a rate limit today. Be a good neighbour: keep to a few requests per second, batch where you can (one create with tabs instead of several calls), and back off exponentially on `429` or `5xx` in case a proxy in front of Orbit starts limiting.

## Endpoints

Examples use these shell variables:

```bash
export ORBIT_URL=https://orbit.liwip.com
export ORBIT_KEY=orb_your_key_here
```

| Method | Path | Scope | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/reports` | read | [List reports](#list-reports) |
| `POST` | `/api/v1/reports` | write | [Create a report](#create-a-report) |
| `GET` | `/api/v1/reports/{ref}` | read | [Get a report](#get-a-report) |
| `PATCH` | `/api/v1/reports/{ref}` | write | [Update a report](#update-a-report) |
| `DELETE` | `/api/v1/reports/{ref}` | write | [Delete a report](#delete-a-report) |
| `POST` | `/api/v1/reports/{ref}/pages` | write | [Add a tab](#add-a-tab) |
| `PATCH` | `/api/v1/reports/{ref}/pages/{pageId}` | write | [Update a tab](#update-a-tab) |
| `DELETE` | `/api/v1/reports/{ref}/pages/{pageId}` | write | [Delete a tab](#delete-a-tab) |
| `GET` | `/api/v1/reports/projects` | read | [List projects](#list-projects) |
| `POST` | `/api/v1/reports/projects` | write | [Create a project](#create-a-project) |
| `PATCH` | `/api/v1/reports/projects/{id}` | write | [Update a project](#update-or-delete-a-project) |
| `DELETE` | `/api/v1/reports/projects/{id}` | write | [Delete a project](#update-or-delete-a-project) |
| `GET` | `/api/v1/reports/teams` | read | [List teams](#teams) |
| `POST` | `/api/v1/reports/teams` | owner only | [Create a team](#teams) |
| `PATCH` | `/api/v1/reports/teams/{id}` | owner only | [Update a team](#teams) |
| `DELETE` | `/api/v1/reports/teams/{id}` | owner only | [Delete a team](#teams) |
| `GET` | `/api/v1/reports/users` | read | [List users](#list-users) |
| `POST` | `/api/v1/reports/files` | write | [Upload a screenshot](#upload-a-screenshot) |
| `GET` | `/api/v1/reports/files/{id}/{name}` | read | Download an uploaded file |
| `POST` | `/api/v1/reports/compose` | app only | [Tidy up report text](#app-only-tidy-up-and-transcribe) |
| `POST` | `/api/v1/reports/transcribe` | app only | [Speech to text](#app-only-tidy-up-and-transcribe) |
| `GET` | `/api/public/reports` | none | [Public board](#public-endpoints) |
| `GET` | `/api/public/report-files/{id}/{name}` | none | [Public screenshot](#public-endpoints) |

`/api/v1/reports/settings` (the webhook URL and secret) is owner-only: it needs the owner signed in to Orbit and answers `403` to every service key. It is not part of this API.

### The report object

```json
{
  "id": "9dea67ac-1a79-4c6c-bc08-aef2a99171df",
  "number": 42,
  "type": "bug",
  "title": "Checkout fails with 500 when the cart has a gift card",
  "body": "Paying for a cart that contains a gift card fails with a 500.\n\n## Steps to reproduce\n...",
  "status": "in_progress",
  "priority": "high",
  "projectId": "3f1c2a9e-5b7d-4e8a-9c0f-1a2b3c4d5e6f",
  "projectIds": ["3f1c2a9e-5b7d-4e8a-9c0f-1a2b3c4d5e6f"],
  "teamIds": [],
  "owners": ["dev@example.com"],
  "reporter": "Storefront crash handler",
  "source": "api",
  "hiddenFromPublic": false,
  "pinnedPageId": null,
  "sortOrder": "a0",
  "createdBy": "api:Storefront",
  "createdAt": "2026-12-15T09:30:00.000Z",
  "updatedAt": "2026-12-15T11:02:10.000Z",
  "statusChangedAt": "2026-12-15T11:02:10.000Z",
  "pages": [
    {
      "id": "1d7f5c0e-2b8a-4f3e-9a61-0c5d8e7b4a21",
      "title": "Fix notes",
      "body": "Root cause: ...",
      "sortOrder": "a0",
      "isPublic": false,
      "createdBy": "api:Storefront",
      "createdAt": "2026-12-15T11:00:00.000Z",
      "updatedAt": "2026-12-15T11:00:00.000Z"
    }
  ],
  "timeline": [
    { "status": "new", "at": "2026-12-15T09:30:00.000Z" },
    { "status": "in_progress", "at": "2026-12-15T11:02:10.000Z" }
  ]
}
```

| Field | Notes |
| --- | --- |
| `projectIds` | Every project, in order; the first is the primary one. |
| `projectId` | The primary project: `projectIds[0]`, or `null`. Kept for older clients. |
| `teamIds` | The teams that handle it, in team order. |
| `owners` | Lowercased emails, sorted. |
| `source` | Defaults to `api` for service keys and `mcp` over MCP, unless you send one. |
| `hiddenFromPublic` | Keeps the report off In the Works even when a project of it is public. |
| `pinnedPageId` | The tab opened first. `null` means the Overview. |
| `sortOrder` | Order within its board column; lower sorts first. |
| `statusChangedAt` | When it last changed stage (or was created). |
| `pages` | Tabs in order. `isPublic` is `false` unless a person switched it on. |
| `timeline` | Every stage it entered, oldest first, moves back included. |

### List reports

`GET /api/v1/reports`

Optional filters, combined with AND:

| Query | Values |
| --- | --- |
| `type` | `bug` or `feature` |
| `status` | `new`, `in_progress` or `done` |
| `project` | Project id or exact name (unknown: `400` listing the names). Matches any of a report's projects. |
| `team` | Team id or exact name, or `none` for reports with no team |
| `owner` | An owner's email |

Returns every matching report (there is no paging; the board is small), sorted by board order and then newest number first, together with all projects, teams and users:

```json
{ "reports": [ { "...": "report objects" } ], "projects": [ ... ], "teams": [ ... ], "users": [ ... ] }
```

```bash
curl -s "$ORBIT_URL/api/v1/reports?type=bug&status=new&project=Storefront" \
  -H "Authorization: Bearer $ORBIT_KEY"
```

There is no full-text search parameter. To search, list with filters and match titles on your side (see the [recipe](#find-an-existing-report-to-avoid-duplicates)).

### Create a report

`POST /api/v1/reports` returns `201 { "report": { ... } }`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `type` | `"bug"` or `"feature"` | yes | |
| `title` | string | yes | 1 to 300 characters. |
| `body` | string | no | Markdown for the Overview. Default `""`. |
| `status` | stage | no | Default `new`. |
| `priority` | priority or `null` | no | |
| `project` | string or `null` | no | Project id or exact name. With `projects`, it becomes the primary one. |
| `projects` | string[] | no | Project ids or names, the first being the primary one. |
| `teams` | string[] | no | Team ids or names. |
| `owners` | string[] | no | Emails from `GET /users`. Unknown emails: `400`. |
| `reporter` | string or `null` | no | Who reported it. |
| `source` | string or `null` | no | Which tool filed it, e.g. `sentry`, `claude`. |
| `hiddenFromPublic` | boolean | no | `true` keeps it off In the Works. Default `false`. |
| `pages` | `{ title, body }[]` | no | Up to 10 extra tabs, created in the same transaction. Titles 1 to 60 characters, unique (case-insensitive). Always private. |
| `pinnedPage` | string | no | Title of one of `pages` to open first, or `"overview"` (the default). |

Unknown projects or teams answer `400` listing the names. A new report goes to the top of its column. In a public project a report created with a service key is public at once unless you send `"hiddenFromPublic": true` (see [Visibility](#visibility-what-is-public)).

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @- <<'JSON'
{
  "type": "bug",
  "title": "Checkout fails with 500 when the cart has a gift card",
  "body": "Paying for a cart that contains a gift card fails with a 500.\n\n## Steps to reproduce\n1. Add a gift card to the cart\n2. Pay with a saved card\n\n## Expected\nThe order is placed.\n\n## Actual\nA 500 page.",
  "priority": "high",
  "reporter": "Storefront crash handler",
  "source": "storefront"
}
JSON
```

### Get a report

`GET /api/v1/reports/{ref}` returns `{ "report": { ... } }` with its tabs and timeline.

```bash
curl -s "$ORBIT_URL/api/v1/reports/42" -H "Authorization: Bearer $ORBIT_KEY"
```

### Update a report

`PATCH /api/v1/reports/{ref}` returns `{ "report": { ... } }`. Only the fields you send change.

| Field | Notes |
| --- | --- |
| `type`, `title`, `body` | `body` replaces the whole Overview. |
| `status` | A real change appends to `timeline`, sets `statusChangedAt` and moves the report to the top of its new column (unless you also send `sortOrder`). |
| `priority` | Or `null`. |
| `projects` | The exact list, the first being the primary one. `[]` clears it. |
| `project` | Without `projects`: replaces the primary project and keeps the others (one already on the report moves to first); `null` removes only the primary project, and the next one (if any) becomes primary; to remove every project send `"projects": []`. A service key moving a report into a public project makes it arrive hidden. |
| `teams` | The exact list. `[]` clears it. |
| `owners` | Replaces the whole list. `[]` clears it. |
| `reporter` | Or `null`. |
| `hiddenFromPublic` | Service keys may set `true`. Setting `false` on a hidden report answers `403`. |
| `sortOrder` | Order key within the column. Copy one from another report, or leave it to Orbit. |
| `pinnedPageId` | A tab's id or exact title (any case) to open first; `null` pins the Overview again. Unknown: `400` listing the tabs. |

```bash
curl -s -X PATCH "$ORBIT_URL/api/v1/reports/42" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"in_progress","owners":["dev@example.com"],"priority":"urgent"}'
```

Move it to another project and pin a tab:

```bash
curl -s -X PATCH "$ORBIT_URL/api/v1/reports/42" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"project":"Storefront","pinnedPageId":"Fix notes"}'
```

### Delete a report

`DELETE /api/v1/reports/{ref}` returns `204`. The report, its tabs and its timeline are deleted for good; the number is not reused. Prefer moving a report to `done`: a delete cannot be undone.

```bash
curl -s -X DELETE "$ORBIT_URL/api/v1/reports/42" -H "Authorization: Bearer $ORBIT_KEY" -w "%{http_code}\n"
```

### Add a tab

`POST /api/v1/reports/{ref}/pages` with `{ "title", "body" }` returns `201 { "page": { ... } }`. The tab goes after the last one and starts private. To change an existing tab, update it instead of adding a second one with the same title.

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/42/pages" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title":"Fix notes","body":"## Root cause\nThe gift card total was a string.\n\n## Fix\nParse it as a decimal (PR #318)."}'
```

### Update a tab

`PATCH /api/v1/reports/{ref}/pages/{pageId}` returns `{ "page": { ... } }`. Fields: `title`, `body` (replaces the whole tab), `sortOrder`, and `isPublic` (service keys may only send `false`; `true` answers `403`).

```bash
curl -s -X PATCH "$ORBIT_URL/api/v1/reports/42/pages/Fix%20notes" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"body":"## Root cause\nThe gift card total was a string.\n\n## Fix\nShipped in 2.14.1."}'
```

### Delete a tab

`DELETE /api/v1/reports/{ref}/pages/{pageId}` returns `204`. Deleting the pinned tab pins the Overview again.

```bash
curl -s -X DELETE "$ORBIT_URL/api/v1/reports/42/pages/Fix%20notes" \
  -H "Authorization: Bearer $ORBIT_KEY" -w "%{http_code}\n"
```

### List projects

`GET /api/v1/reports/projects` returns `{ "projects": [ { "id", "name", "color", "isPublic", "sortOrder", "createdAt", "updatedAt" } ] }`.

```bash
curl -s "$ORBIT_URL/api/v1/reports/projects" -H "Authorization: Bearer $ORBIT_KEY"
```

### Create a project

`POST /api/v1/reports/projects` with `{ "name", "color"? }` returns `201 { "project": { ... } }`. A duplicate name (any case) answers `409`. Only the owner, signed in, can create a public project or change `isPublic`: a service key sending `"isPublic": true` gets `403`.

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/projects" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Storefront"}'
```

### Update or delete a project

`PATCH /api/v1/reports/projects/{id}` takes `name`, `color`, `sortOrder` (and `isPublic`, owner only) and returns `{ "project": { ... } }`. `DELETE /api/v1/reports/projects/{id}` returns `204`; its reports stay and keep their other projects, the next one becoming primary (none if it was the only one). Both take the project id, not the name.

```bash
curl -s -X PATCH "$ORBIT_URL/api/v1/reports/projects/$PROJECT_ID" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Storefront web"}'
```

### Teams

`GET /api/v1/reports/teams` returns `{ "teams": [ { "id", "name", "color", "sortOrder", "members" } ] }`; `members` are lowercased emails, sorted. Anyone with read access can list teams and tag reports with them.

Only the owner, signed in to Orbit, changes teams; service keys and other people get `403`.

- `POST /api/v1/reports/teams` with `{ "name", "color"?, "members"? }` returns `201 { "team": { ... } }`.
- `PATCH /api/v1/reports/teams/{id}` takes `name`, `color`, `members` (the exact list) and `sortOrder`, and returns `{ "team": { ... } }`.
- `DELETE /api/v1/reports/teams/{id}` returns `204`; its reports stay, without it.

Names are unique in any case (`409`). Members you add must be emails from `GET /users` (unknown: `400`); someone already on a team who has since left Orbit can stay on it or be removed.

### List users

`GET /api/v1/reports/users` returns `{ "users": [ { "email", "name"? } ] }`: everyone who can sign in to Orbit, and so everyone a report can be assigned to.

```bash
curl -s "$ORBIT_URL/api/v1/reports/users" -H "Authorization: Bearer $ORBIT_KEY"
```

### Upload a screenshot

`POST /api/v1/reports/files` stores a PNG, JPEG, GIF, WebP or PDF of up to 10 MB and returns `201`:

```json
{
  "url": "/api/v1/reports/files/0b6f1a52-5d0e-4c55-9d0a-2f1e7f4c9a10/crash.png",
  "name": "crash.png",
  "contentType": "image/png",
  "markdown": "![crash.png](/api/v1/reports/files/0b6f1a52-5d0e-4c55-9d0a-2f1e7f4c9a10/crash.png)"
}
```

Paste `markdown` as is into a report body or tab (images render inline, PDFs as a link). The bytes must match the declared type (`415` otherwise); SVG is not accepted. If the server has no file storage configured it answers `501`.

Multipart, field `file`:

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/files" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -F "file=@crash.png;type=image/png"
```

Or JSON with base64 (handy for AI agents); `dataBase64` may also be a `data:` URL:

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/files" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"filename\":\"crash.png\",\"contentType\":\"image/png\",\"dataBase64\":\"$(base64 < crash.png | tr -d '\n')\"}"
```

A JSON upload is a third larger than the file because of base64. A screenshot linked from a report is public only while that report (or a public tab that links to it) is on In the Works.

### App only: tidy up and transcribe

These two power smart report writing in the Orbit app (web, phone and desktop). They need a person signed in to Orbit; every service key or other `Bearer` token gets `403` with `{"error":"Only a person signed in to Orbit can use this."}`. Reports filed through this API, MCP or a service key are never reformatted. Neither endpoint saves anything.

`POST /api/v1/reports/compose` takes raw typed or spoken text and returns a concise Markdown version: grammar and spelling fixed, short lines and bullets, headings only when the text has distinct parts, code and errors in fenced blocks. It keeps every fact, number, name, link and error message and adds nothing.

```json
{ "kind": "report", "type": "bug", "title": "", "text": "so um when i click export on the invoices page nothing happens, chrome 131" }
```

| Field | Rules |
| --- | --- |
| `kind` | `report` (a new bug report or feature request) or `page` (a tab on one) |
| `type` | `bug` or `feature`; required when `kind` is `report` |
| `title` | Optional, up to 300 characters |
| `text` | 1 to 20,000 characters (body up to 64 KB) |

`200` answers `{ "title", "body", "changed" }`. A report title is at most 120 characters, sentence case and specific; a tab title at most 60 (the one given, or a short suggestion). `changed` is `false` when the text comes back as sent: for a long input whose tidied body lost more than 60% of it, the server refuses the result. Errors: `400` for an invalid body, `503` `{"error":"AI formatting isn't set up on this server."}` with no AI provider, `502` when the provider fails and `504` after 20 s.

`POST /api/v1/reports/transcribe` takes multipart field `audio` (webm, mp4, ogg or wav, up to 10 MB, as for the assistant's voice input) and answers `{ "text": "..." }`. It runs no assistant command. `503` when speech to text isn't configured.

### Public endpoints

No key needed. These show only what [Visibility](#visibility-what-is-public) allows.

| Endpoint | Returns |
| --- | --- |
| `GET /api/public/reports` | `{ "reports": [...], "projects": [{ "name", "color" }] }`, cached 60 s. Each report has `number`, `type`, `title`, `body`, `status`, `priority`, `project` (its first public project), `projects` (all its public ones), `createdAt`, `updatedAt`, `timeline`, `pinnedPageId` and its public `pages`. |
| `GET /api/public/report-files/{id}/{name}` | A screenshot, only while a public report or public tab links to it. |
| `https://orbit.liwip.com/board` | In the Works, the public board (web page). |
| `https://orbit.liwip.com/r/<number>` | The share link for one public report (web page). |

```bash
curl -s "$ORBIT_URL/api/public/reports"
```

## Visibility: what is public

Nothing is public unless one of its projects is marked public (a report with several is public if any of them is), and only the Orbit owner, signed in, can mark a project public.

| Situation | Signed-in person (Orbit app) | Service key or MCP |
| --- | --- | --- |
| Create a report in a public project | Private by default (hidden from In the Works) | Public at once, unless sent with `"hiddenFromPublic": true` |
| Create a report in private projects only, or no project | Never public | Never public |
| Make a hidden report public (`hiddenFromPublic: false`) | Allowed | `403` |
| Hide a report (`hiddenFromPublic: true`) | Allowed | Allowed |
| Move a report into a public project | Keeps its hidden flag | Arrives hidden |
| New tabs (with the report or added later) | Private | Private |
| Make a tab public (`isPublic: true`) | Allowed | `403` |
| Make a tab private (`isPublic: false`) | Allowed | Allowed |
| Mark a project public or private | Owner only | `403` |

What a public report shows:

| Shown | Never shown |
| --- | --- |
| Number, type, title, body, stage, priority, names and colors of its public projects, created and updated times, timeline, public tabs, the pinned tab if it is public | Report id, private projects, teams, owners, reporter, source, `createdBy`, private tabs, any email address |

Email addresses in the title, body and public tabs are masked: `@jane@example.com` (a mention) shows as `@jane`, any other address as `[email hidden]`. Screenshot links are rewritten to the public file route.

Write every report in a public project as if strangers will read it: they will.

## Webhooks

The Orbit owner can set one webhook URL (https only) and its secret in **Settings > Reports > Webhook**. Orbit then POSTs JSON to it whenever a report changes, whether the change came from the app, a service key or MCP.

| Event | When |
| --- | --- |
| `report.created` | A report was created. |
| `report.status_changed` | Its stage changed. `previous.status` holds the old stage. |
| `report.owners_changed` | Its owners changed. `previous.owners` holds the old list. |
| `report.updated` | Type, title, body, priority, projects, teams, reporter, hidden flag or pinned tab changed, or a tab was added, changed or deleted. A pure reorder (`sortOrder` only) sends nothing. When projects or teams changed, `previous.projectIds` and `previous.teamIds` hold the old lists. |
| `report.deleted` | A report was deleted. `report` is its last state. |

One `PATCH` can send several events, in this order: `status_changed`, `owners_changed`, `updated`.

Payload:

```json
{
  "event": "report.status_changed",
  "report": { "id": "9dea67ac-...", "number": 42, "status": "done", "...": "the full report object" },
  "previous": { "status": "in_progress" },
  "actor": "api:Storefront",
  "url": "https://orbit.liwip.com/?report=9dea67ac-1a79-4c6c-bc08-aef2a99171df",
  "sentAt": "2026-12-15T12:00:00.000Z"
}
```

Headers:

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `User-Agent` | `Orbit-Webhook` |
| `X-Orbit-Event` | The event name |
| `X-Orbit-Delivery` | A new UUID per delivery |
| `X-Orbit-Signature` | `sha256=` followed by the hex HMAC-SHA256 of the raw body, keyed with the secret |

Delivery: events are sent in the background after Orbit answers the request, in order, one attempt each with a 5 second timeout. Redirects are not followed. **There are no retries**: a failed delivery is logged and dropped. Answer with any 2xx quickly and do the work afterwards, and if you must not miss a change, also re-read the reports you care about now and then.

Verify the signature against the raw request body, before parsing it, with a constant-time compare.

Node (Express):

```js
import crypto from "node:crypto";
import express from "express";

const app = express();
const secret = process.env.ORBIT_WEBHOOK_SECRET;

app.post("/orbit", express.raw({ type: "application/json" }), (req, res) => {
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(req.body).digest("hex");
  const given = req.get("X-Orbit-Signature") ?? "";
  const ok = given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return res.sendStatus(401);
  const event = JSON.parse(req.body.toString("utf8"));
  res.sendStatus(204);
  console.log(event.event, `#${event.report.number}`, event.report.status);
});

app.listen(3000);
```

Python (Flask):

```python
import hashlib, hmac, os
from flask import Flask, request, abort

app = Flask(__name__)
SECRET = os.environ["ORBIT_WEBHOOK_SECRET"].encode()

@app.post("/orbit")
def orbit():
    raw = request.get_data()
    expected = "sha256=" + hmac.new(SECRET, raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get("X-Orbit-Signature", "")):
        abort(401)
    event = request.get_json()
    print(event["event"], event["report"]["number"], event["report"]["status"])
    return "", 204
```

Making a new secret in Settings stops the old one at once, so deploy the new secret right after.

## MCP alternative

AI clients that speak MCP (Claude, ChatGPT, Cursor) can use the same service key at `https://orbit.liwip.com/mcp` (Streamable HTTP, JSON-RPC 2.0, header `Authorization: Bearer <key>`). `tools/list` shows only the tools the key's scopes allow.

| Tool | Scope | Does |
| --- | --- | --- |
| `submit_bug_report` | write | Create a bug: `title`, `body`, `project`, `owners`, `priority`, `reporter`, `source`, `pages`, `pinnedPage` |
| `submit_feature_request` | write | Same, for a feature request |
| `list_reports` | read | Filter by `type`, `status`, `project`, `owner` |
| `get_report` | read | By `id` or number, with tabs |
| `update_report` | write | `status`, `owners`, `priority`, `title`, `body`, `project` |
| `add_report_page` | write | Add a tab: `report`, `title`, `body` |
| `update_report_page` | write | Change a tab: `report`, `page` (id or title), `title`, `body` |
| `list_report_projects` | read | Projects to file under |

The MCP tools take one `project` and never set teams. Use the REST API for several projects or for teams.
| `list_report_users` | read | People to assign |

MCP cannot delete reports or tabs, upload files, pin a tab or hide a report; use REST for those. Reports filed over MCP get `source: "mcp"` unless the tool call sends one.

```bash
curl -s -X POST "$ORBIT_URL/mcp" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_reports","arguments":{"type":"bug","status":"new"}}}'
```

## Recipes

### File a bug from a crash handler

Node 18 or later. Never let reporting crash the crash handler, and keep secrets out of the stack and context you send.

```js
const ORBIT_URL = process.env.ORBIT_URL ?? "https://orbit.liwip.com";
const ORBIT_KEY = process.env.ORBIT_KEY;

async function reportCrash(err, context = {}) {
  const firstLine = String(err?.message ?? err).split("\n")[0].slice(0, 200);
  const body = [
    `An uncaught error crashed ${context.service ?? "the service"}.`,
    "",
    "## Error",
    "```text",
    String(err?.stack ?? err).slice(0, 8000),
    "```",
    "",
    "## Environment",
    `- Service: ${context.service ?? "unknown"}`,
    `- Version: ${context.version ?? "unknown"}`,
    `- Node: ${process.version}`,
    `- Time (UTC): ${new Date().toISOString()}`,
  ].join("\n");
  try {
    const res = await fetch(`${ORBIT_URL}/api/v1/reports`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ORBIT_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "bug",
        title: `Crash in ${context.service ?? "service"}: ${firstLine}`.slice(0, 300),
        body,
        priority: "high",
        project: context.project,
        reporter: "Crash handler",
        source: context.service,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error("Orbit report failed:", res.status, await res.text());
  } catch (e) {
    console.error("Orbit report failed:", e);
  }
}

process.on("uncaughtException", async (err) => {
  await reportCrash(err, { service: "storefront", version: process.env.APP_VERSION });
  process.exit(1);
});
```

A crash loop files one report per crash. Check for an open report with the same title first ([recipe](#find-an-existing-report-to-avoid-duplicates)) or remember what you filed in the last hour.

### File a feature request with tabs in one call

The Overview holds the problem and proposal; "Acceptance criteria" and "Design notes" are tabs, created with the report in one transaction. `pinnedPage` picks the tab opened first.

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @- <<'JSON'
{
  "type": "feature",
  "title": "Export invoices as CSV from the invoices list",
  "body": "Finance copies invoices into a spreadsheet by hand every month.\n\n## Problem\nThere is no export, so month-end takes half a day.\n\n## Proposal\nAn **Export CSV** button on the invoices list that downloads the current filter.",
  "priority": "medium",
  "reporter": "Finance team",
  "pages": [
    {
      "title": "Acceptance criteria",
      "body": "- [ ] One row per invoice, with number, customer, total, currency and status\n- [ ] Respects the current filter\n- [ ] Dates in UTC, ISO-8601\n- [ ] Works for 10,000 invoices in under 5 s"
    },
    {
      "title": "Design notes",
      "body": "Reuse the export menu from Orders.\n\n```mermaid\nflowchart LR\n  List --> Export --> Download\n```"
    }
  ],
  "pinnedPage": "overview"
}
JSON
```

### Append "Fix notes" later

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/42/pages" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @- <<'JSON'
{
  "title": "Fix notes",
  "body": "## Root cause\nThe gift card total arrived as a string and was added to a number.\n\n## Fix\nParse totals as decimals at the API boundary. PR #318.\n\n## Risk\nLow: covered by new tests."
}
JSON
```

If the tab may already exist, update it instead: `PATCH /api/v1/reports/42/pages/Fix%20notes` (`404` means it doesn't exist yet).

### Move to done with a "Proof" tab

Add the evidence, pin it so it opens first, then close the report:

```bash
curl -s -X POST "$ORBIT_URL/api/v1/reports/42/pages" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title":"Proof","body":"Verified on production, 2.14.1.\n\n| Check | Result |\n| --- | --- |\n| Gift card + saved card | Order placed |\n| Gift card only | Order placed |"}'

curl -s -X PATCH "$ORBIT_URL/api/v1/reports/42" \
  -H "Authorization: Bearer $ORBIT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"status":"done","pinnedPageId":"Proof"}'
```

### Find an existing report to avoid duplicates

List open reports of the same type (and project), then match the title. With `jq`:

```bash
curl -s "$ORBIT_URL/api/v1/reports?type=bug" -H "Authorization: Bearer $ORBIT_KEY" \
  | jq '[.reports[] | select(.status != "done") | select(.title | ascii_downcase | contains("gift card")) | {number, title, status}]'
```

If you find a match, add a tab or update its body instead of filing a new report. In code, compare a normalized title (lowercase, numbers and ids stripped), or put your own fingerprint (for example an error hash) in the body and look for it.
