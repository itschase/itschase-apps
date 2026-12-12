# itschase-apps

Shared services for itschase apps. The first service receives opt-in BlockTok diagnostic reports at `POST /api/blocktok/v1/reports` and lists them in the private `/blocktok/inbox/`.

Reports contain software versions and ordered tuples of relative time in milliseconds, event scope, event code, and a local operation number or zero. Schema 2 also records recognized technical evidence such as playback and window classes, renderer state, detector decisions, and foreground transitions. UI class and selector details must follow a bounded runtime symbol format. All other details must match the fixed vocabulary. The server rejects free text and unknown fields. Reports expire after seven days. Stable update metadata and downloads stay on GitHub.

Anyone can submit an opted-in report without credentials. Intake is limited using the Cloudflare edge IP for abuse prevention, with no IP field in stored reports. The separate review key can read the inbox using HTTP Basic with username `reviewer` or an Authorization bearer header. Store it outside the repository. Use HTTPS. Do not log report payloads or authentication headers.

The Worker uses a dedicated KV namespace bound as `REPORTS`, a rate limiter bound as `REPORT_LIMIT` (six requests per 60 seconds per edge IP), and the `REVIEW_KEY` secret. Run the offline tests with `node --test worker.test.mjs blocktok-v3.test.mjs`.

## Private GitHub tickets

A separate PRIVATE_TICKET_KEY authenticates the receipt-only queue at
/api/blocktok/v1/private-ticket-queue. When configured, new uploads produce queue
entries alongside the existing seven-day report. The queue key cannot read the
review inbox. The private GitHub issue links to the report; it does not retain a
copy of the report. No reports are backfilled.

## Direct issue creation

When GITHUB_ISSUE_CREATE_TOKEN is configured, the Worker creates the public ticket
as soon as it stores the diagnostic receipt, without a GitHub Actions dispatch.
Use a fine-grained credential restricted to itschase/BlockTok, with Issues: write
only. Store it as a Cloudflare secret. By default the ticket contains only an opaque marker,
BlockTok release number, and triage fields, never the diagnostic or inbox link.
Do not switch off scheduled filing until direct creation has been verified.
Clients that disclose public GitHub publication before the user sends may set
`BlockTok-Report-Visibility: public-github-v1`. The Worker embeds the validated
report in the issue body, with numbered issue comments for longer reports.
The original upload still expires after seven days; the GitHub copy does not.
Existing clients omit this header and their report is not published.

## Preview update feed

`GET /api/blocktok/v1/update/preview` is a public, read-only compatibility route for older previews. It looks for the latest published `vMAJOR.MINOR.PATCH-preview.BUILD` prerelease in the fixed BlockTok GitHub repository and verifies the official release page, the exact two asset URLs, uploaded state, size bounds, and SHA-256 digests. The response matches the existing preview client: `{preview:null}` if GitHub returned a valid list without a preview, or `{preview:{...}}` for a verified candidate. Upstream errors and invalid candidates return 503; only successful responses are edge-cached for two minutes. No diagnostics, storage bindings, or downloads pass through this route. Retired preview releases are excluded even if upstream metadata is stale.

## Per-build diagnostics and update policy

`GET /api/blocktok/v1/policy?version=1.2.51&preview=2` checks an exact client build. Use preview `0` for the stable channel. The no-store JSON contains `schema` (1), the queried `version` and numeric `preview`, boolean `collectLogs`, and `update`. Update metadata is independently verified for the requested channel; `null` means none was offered or verified. Clients compare the update against their installed build. The query requires no account, device, or session identifiers.

`BLOCKTOK_AUTO_LOG_BUILDS` is a plain-text Worker variable containing a comma-separated list of exact `version:preview` pairs. Example: `1.2.72:0` allows only BlockTok 1.2.72 stable. An unset or empty variable disables all automatic session logging. Invalid entries disable the entire list. This permission does not replace the user's separate opt-in.

Automatic session intake (`POST` and `PATCH /api/blocktok/v1/session`) requires the numeric `BlockTok-Preview` header and an allowlisted `blocktok` version in the report. Disabled or legacy builds cannot create or append automatic issue data, but the Worker cannot change how already-installed software collects logs locally. Manual reports and the existing preview feed are unchanged.

## BlockTok schema 3

`POST /api/blocktok/v3/diagnostics` accepts a report up to 144 KiB with at most 600 chronological events. A row carries relative milliseconds, scope, event code, operation, fixed details, visit, and an optional structured record. The report includes counts for skipped, trimmed, and coalesced evidence. Layout samples use bounded class names and fixed roles, regions, and visibility states.

- Explicit Send uses visibility `public-github-v3`, a random `BlockTok-Submission` UUID, and batch number `1`. Only this mode accepts bounded public post evidence from a Flag. Fields can be unavailable or withheld. The client binds them to the visibly flagged item, excludes the signed-in account, and filters private text. The receiver separately enforces the field keys and grammar and encodes punctuation before rendering values as issue text.
- Automatic diagnostics use visibility `public-session-v3`, `BlockTok-Consent: granted`, and the exact `BlockTok-Preview` policy. The session reuses its submission UUID and sends monotonically increasing `BlockTok-Batch` numbers. Automatic rows never include public post text.
- A published receipt identifies the issue, batch sequence, exact request SHA-256, and row count. The publisher checks each returned GitHub issue or comment body. It keeps the next part and the last receipt in a SQLite Durable Object per submission. An uncertain write is reconciled against GitHub by comparing the exact rendered body and publication marker. If the write cannot be confirmed, the batch stays unacknowledged. Retry the same batch with the same bytes. Publisher state expires seven days after activity, while published issues retain their usual GitHub lifecycle.

### Deploying the receiver

Use `runtime.mjs` as the Worker entry point and upload `worker.mjs`, `blocktok-delivery.mjs`, and `blocktok-public-fields.mjs` alongside it. Preserve existing bindings, configuration, secrets, and the exact `BLOCKTOK_AUTO_LOG_BUILDS` value. Bind `BLOCKTOK_REPORT_PUBLISHER` to `BlockTokReportPublisher` in the same Worker. Provision that class with SQLite storage when first deploying it. Later versions must keep the binding and its namespace.

`GET /api/blocktok/v3/diagnostics` shows schema and binding readiness without writing a report. Verify that the legacy v1 policy and validation still work before the client release. Use a real flagged Send to verify that its full accepted batch appears in GitHub, then verify a separately opted-in automatic append on an eligible build. An HTTP connection or the readiness response only checks the receiver itself.

## Website staging

This branch is intentionally staging-only. The reviewed Cloudflare preview is
https://apps-editor-staging.itschase.workers.dev/. It does not replace the live
`apps` Worker. Its publication token is absent, automatic diagnostic collection
is off, and the BlockTok console does not edit the live policy. Do not attach the
production publisher namespace, issue token, review or queue secrets to this Worker.

    bun install --frozen-lockfile
    npm run stage:check
    npm test
    npm run test:stage-runtime

The runtime test uses local workerd and SQLite, not Discord or GitHub credentials.
It exercises an unapproved user, an approved identity, single-use OAuth state,
private drafts/media, revision publishing and restore, and new runtime instances
using the same state. `wrangler.staging.jsonc` targets **apps-editor-staging**
only. For local browser testing: `npm run stage:local`. Use a local HTTPS setup
matching your configured OAuth origin if testing Discord outside the runtime suite.

### Enable the owner login on staging

1. In the selected Discord application's OAuth2 settings, register
   `https://apps-editor-staging.itschase.workers.dev/auth/callback` exactly.
2. On **apps-editor-staging**, set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`
   and `ADMIN_DISCORD_USER_ID` in Cloudflare settings. Use a secret for
   `DISCORD_CLIENT_SECRET`; never paste credentials into source, a PR, or a chat.
   Set `DISCORD_BOT_TOKEN` as a secret only if guild inspection should be enabled.
   The Discord public key is not needed for login or read-only guild inspection.
3. Sign in with the owner account, verify a different account is denied, and test
   draft/save/preview/publish/restore on a disposable page, then archive it.

### Before promoting to production

- Register the exact production callback
  `https://apps.itschase.workers.dev/auth/callback` and separately provision its
  Discord credentials. Do not copy staging content or sessions to production.
- Preserve every live receiver binding, secret, and existing publisher SQLite
  namespace. On production **only** add an `AppsSiteState` SQLite migration; never
  replay the staging migration or recreate `BlockTokReportPublisher`. Preserve the
  exact production build allowlist and existing rate limiting. The one-line
  1.2.75 numeric flag compatibility change mirrors the already deployed fix.
- Upload a non-active candidate first. Check the asset bundle, OAuth origin,
  receiver routes, deployment bindings, and compare exact preserved resource IDs.
  The policy editor remains read-only until a separate, explicit control migration.
- Keep the current production deployment version as rollback. Immediately after
  a cutover, recheck homepage, private route denial, live owner sign-in, receiver
  publication readiness, 1.2.75 collection policy, and a separately opted-in test
  session. If a check fails, roll back to that retained version; don't delete
  Durable Object namespaces.
