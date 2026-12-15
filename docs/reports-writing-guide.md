# Writing Orbit reports

Rules for services and AI agents that file and maintain bug reports and feature requests in Orbit. The API itself is described in [`/docs/reports-api.md`](https://orbit.liwip.com/docs/reports-api.md).

A good report lets a teammate who has never seen the problem understand it, reproduce it and know when it is done, in under a minute.

## Before you write

1. **Look for a duplicate.** List open reports of the same type (and project) and compare titles (see [Duplicates](#duplicates)). Update or add a tab to an existing report instead of filing a new one.
2. **Pick the type.** Something that worked and broke, or behaves differently from what it should: `bug`. Something new or a change in intended behaviour: `feature`.
3. **Pick the project** from `GET /api/v1/reports/projects`. Use the exact name. If none fits, leave `project` out; don't guess and don't create projects for one report.
4. **Pick owners** only from `GET /api/v1/reports/users`, and only when you know who should own it. Leave owners empty rather than guess.

## Titles

| Do | Don't |
| --- | --- |
| Say what is wrong or wanted, specifically: "Checkout fails with 500 when the cart has a gift card" | "Bug in checkout", "Error", "Feature idea" |
| Lead with the user-visible symptom or the outcome wanted | Lead with internals: "NullPointerException in CartService" (put that in the body) |
| One line, ideally under 80 characters (300 is the hard limit) | Prefixes like "[BUG]" or "Feature request:" (the type already says it) |
| Sentence case, no trailing period | ALL CAPS, emoji, ticket numbers |
| For features, a verb phrase: "Export invoices as CSV from the invoices list" | A question: "Can we have CSV export?" |

Keep titles stable. Other services search by title to avoid duplicates, so don't rename a report for small wording changes.

## Body templates

The body is the **Overview** tab. Open with a one or two sentence summary, then use `##` sections. Leave out a section you have nothing for rather than writing "N/A".

### Bug

````markdown
Paying for a cart that contains a gift card fails with a 500. Affects every customer using gift cards since 2.14.0.

## Steps to reproduce
1. Add any gift card to the cart
2. Add one physical item
3. Pay with a saved card

## Expected
The order is placed and the confirmation page shows.

## Actual
A 500 error page. The card is not charged.

## Environment
- Service: storefront 2.14.0 (commit 3f9c1e2)
- Browser: Safari 18 on iOS 18.2
- Region: production, ap-south-1
- First seen (UTC): 2026-12-15T09:30:00Z
- Frequency: every attempt, about 40 failures an hour

## Logs
```text
TypeError: Cannot add property total, object is not extensible
    at applyGiftCard (cart/totals.ts:88:14)
    at checkout (checkout/handler.ts:41:9)
```

## Screenshots
![checkout-500.png](/api/v1/reports/files/0b6f1a52-5d0e-4c55-9d0a-2f1e7f4c9a10/checkout-500.png)
````

Notes:

- **Steps** are numbered and start from a known state. Include test data that is safe to share.
- **Expected vs actual** are separate sections, each one or two sentences.
- **Environment** lists only what helps: version or commit, platform, region, first seen, frequency.
- **Logs** go in fenced code blocks with a language (`text`, `json`, `sql`). Trim them to the relevant 20 to 50 lines; put a long log in a file or a tab.
- **Screenshots**: upload with `POST /api/v1/reports/files` and paste the `markdown` right where it helps the reader (for example right under a reproduction step or actual result, not only at the bottom). Optional size and alignment can be added in the image title: `![Error modal](/api/v1/reports/files/.../shot.png "w=520 align=center")`. Crop to the relevant part and blur anything personal first.

### Feature request

````markdown
Finance copies invoices into a spreadsheet by hand every month; a CSV export would save about half a day at month-end.

## Problem
There is no way to get invoices out of the admin app. Finance copies them one by one, which is slow and error-prone.

## Proposal
An **Export CSV** button on the invoices list that downloads the invoices matching the current filter.

## Acceptance criteria
- [ ] One row per invoice: number, customer, total, currency, status, issued date
- [ ] Respects the current filter and sort
- [ ] Dates in UTC, ISO-8601
- [ ] 10,000 invoices export in under 5 s

## Open questions
- Should credit notes be included or exported separately?
- Do we need XLSX as well, or is CSV enough?
````

Notes:

- **Problem** comes first and says who is affected and how much it costs them. A proposal without a problem gets rejected.
- **Proposal** describes the change from the user's side. Implementation ideas belong in a "Design notes" tab.
- **Acceptance criteria** are a task list (`- [ ]`) of observable, testable outcomes.
- **Open questions** list decisions a person must make. Don't invent answers.

## Tabs

The Overview should stand on its own. Add a tab when content is long, has its own audience, or arrives later in the report's life. Create tabs with the report (`pages` on create) when you already have them; add them later with `POST /{ref}/pages`.

Use these names exactly, so people and other services find them:

| Tab | When | Contents |
| --- | --- | --- |
| `Overview` | Always (it is the body, not a tab) | Summary and the template sections above |
| `Acceptance criteria` | Features with more than a handful of criteria | Task list of testable outcomes |
| `Design notes` | Features with a design or technical approach | Approach, alternatives considered, diagrams |
| `Fix notes` | When a fix is made or proposed | Root cause, the fix, PR links, risk, follow-ups |
| `Proof` | When moving to `done` | Evidence it works: what was checked, where, results, screenshots |
| `Test results` | After a test run worth keeping | Table of cases and outcomes, environment, run link |
| `Team update <date>` | Progress notes on long-running reports | What changed, what's next, blockers. Date as `YYYY-MM-DD`, e.g. `Team update 2026-12-15` |

Rules:

- Titles are 60 characters at most and unique per report. Update an existing tab (`PATCH /{ref}/pages/{title}`) instead of adding "Fix notes 2".
- Don't repeat the Overview in a tab. Link back to it in words ("see Overview") if needed.
- Pin the tab a reader should see first with `pinnedPageId` (for example `Proof` once done). Otherwise leave the Overview pinned.
- Tabs you create are private. Only a person in Orbit can make one public.

## Markdown

Orbit renders GitHub-flavoured markdown:

| Feature | Example |
| --- | --- |
| Headings | `## Steps to reproduce` (start at `##`; the title is the `#`) |
| Lists and task lists | `1. Step`, `- item`, `- [ ] todo`, `- [x] done` |
| Tables | `\| Check \| Result \|` with a `\| --- \| --- \|` row |
| Fenced code with a language | ```` ```ts ````, ```` ```json ````, ```` ```text ```` |
| Mermaid diagrams | ```` ```mermaid ```` with `flowchart`, `sequenceDiagram` and so on |
| Links and images | `[PR #318](https://...)`, `![shot.png](/api/v1/reports/files/...)` |
| Person mentions | `@jane@example.com`: an Orbit user's email after `@` |
| Emphasis | `**bold**`, `*italic*`, `` `code` `` |

Keep formatting plain: short paragraphs, no raw HTML, no decorative emoji.

## Never include

- **Secrets**: passwords, API keys, service keys, tokens, session cookies, private keys, signed URLs, connection strings. Scrub logs before sending: look for `Authorization:`, `Bearer `, `token=`, `key=`, `password`, `secret`.
- **Personal data** beyond what the fix needs: no customer names, phone numbers, addresses, payment details or government IDs. Use an internal id ("customer 18342") instead.
- **Email addresses** except as `@email` mentions of Orbit users. Emails are masked on the public board anyway (`[email hidden]`), but they still show to everyone in Orbit.
- **Internal hostnames, IPs and file paths** in reports filed under a public project. Anything in a public project's report body can be read by anyone.
- Speculation presented as fact. Say "likely cause" when it isn't confirmed.

## Size

| Part | Aim for | Hard limit |
| --- | --- | --- |
| Title | under 80 characters | 300 |
| Overview | under 5,000 characters | 100,000 |
| Tab | under 10,000 characters | 100,000 |
| Logs in a body | 20 to 50 relevant lines | Use a tab or file beyond that |
| Whole request | well under 256 KB | 256 KB |

If a report needs more, the extra probably belongs in a tab, an uploaded file or a linked document.

## Duplicates

Before creating, list open reports of the same type (and project) and compare:

1. Normalize titles: lowercase, strip numbers, ids, quotes and punctuation.
2. Treat it as a duplicate if the normalized titles match, or if your fingerprint (for example an error hash written in the body as `Fingerprint: 8f2c...`) appears in an open report's body.
3. On a match, don't create. Add or update a tab (for example "Team update 2026-12-15" with the new occurrence count), or update the body's Environment section.
4. A report in `done` that matches is a regression: file a new bug and mention the old one ("Regression of #42").

Never file more than one report per distinct problem per hour from an automated source.

## Priority

| Priority | Meaning | Examples |
| --- | --- | --- |
| `urgent` | Broken for many users now, data loss, security or money at risk. Someone should act today. | Checkout down, payments double-charged, data leak |
| `high` | A core flow is broken for some users, or a workaround is painful. This week. | Gift card checkout fails, sign-in fails on one browser |
| `medium` | Wrong but there is a reasonable workaround, or a valuable feature. Soon. | Export missing, wrong sort order |
| `low` | Cosmetic, rare, or nice to have. | Typo, alignment, minor polish |
| `null` | Unknown. Let a person decide. | Most feature requests from automated sources |

Automated sources should only use `urgent` when they can measure the impact (error rate, failed payments). When unsure, pick one level lower or leave it `null`.

## Updating reports

- Move stages honestly: `in_progress` when work starts, `done` only with a `Proof` tab or a clear statement of what was verified.
- Change `body` only to correct or complete the original description. Put progress in tabs, not in the Overview.
- Don't reassign owners a person set, and don't clear fields you didn't set.
- Don't delete reports. Move them to `done` and say why ("Duplicate of #42", "Won't do: replaced by #57").
