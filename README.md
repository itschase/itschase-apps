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

`BLOCKTOK_AUTO_LOG_BUILDS` is a plain-text Worker variable containing a comma-separated list of exact `version:preview` pairs. Example: `1.2.72:0` allows only BlockTok 1.2.72 stable. On the Apps Worker, this variable is only a one-time migration input; afterward edit the dashboard. For standalone receiver deployments, an unset or empty variable disables automatic session logging. Invalid entries disable the entire list. This permission does not replace the user's separate opt-in.

Automatic session intake (`POST` and `PATCH /api/blocktok/v1/session`) requires the numeric `BlockTok-Preview` header and an allowlisted `blocktok` version in the report. Disabled or legacy builds cannot create or append automatic issue data, but the Worker cannot change how already-installed software collects logs locally. Manual reports and the existing preview feed are unchanged.

## BlockTok schema 3

`POST /api/blocktok/v3/diagnostics` accepts a report up to 144 KiB with at most 600 chronological events. A row carries relative milliseconds, scope, event code, operation, fixed details, visit, and an optional structured record. The report includes counts for skipped, trimmed, and coalesced evidence. Layout samples use bounded class names and fixed roles, regions, and visibility states.

- Explicit Send uses visibility `public-github-v3`, a random `BlockTok-Submission` UUID, and batch number `1`. Only this mode accepts bounded public post evidence from a Flag. Fields can be unavailable or withheld. The client binds them to the visibly flagged item, excludes the signed-in account, and filters private text. The receiver separately enforces the field keys and grammar and encodes punctuation before rendering values as issue text.
- Automatic diagnostics use visibility `public-session-v3`, `BlockTok-Consent: granted`, and the exact `BlockTok-Preview` policy. The session reuses its submission UUID and sends monotonically increasing `BlockTok-Batch` numbers. Automatic rows never include public post text.
- A published receipt identifies the issue, batch sequence, exact request SHA-256, and row count. The publisher checks each returned GitHub issue or comment body. It keeps the next part and the last receipt in a SQLite Durable Object per submission. An uncertain write is reconciled against GitHub by comparing the exact rendered body and publication marker. If the write cannot be confirmed, the batch stays unacknowledged. Retry the same batch with the same bytes. Publisher state expires seven days after activity, while published issues retain their usual GitHub lifecycle.

### Deploying the receiver

Use `runtime.mjs` as the Worker entry point and upload `worker.mjs`, `blocktok-delivery.mjs`, and `blocktok-public-fields.mjs` alongside it. Preserve existing bindings, configuration, secrets, and the exact `BLOCKTOK_AUTO_LOG_BUILDS` value. Bind `BLOCKTOK_REPORT_PUBLISHER` to `BlockTokReportPublisher` in the same Worker. Provision that class with SQLite storage when first deploying it. Later versions must keep the binding and its namespace.

`GET /api/blocktok/v3/diagnostics` shows schema and binding readiness without writing a report. Verify that the legacy v1 policy and validation still work before the client release. Use a real flagged Send to verify that its full accepted batch appears in GitHub, then verify a separately opted-in automatic append on an eligible build. An HTTP connection or the readiness response only checks the receiver itself.

## Apps website: production and local testing

The public site runs on the existing `apps` Worker at
https://apps.itschase.workers.dev/. There is no public preview endpoint.
`wrangler.local.jsonc` is for local development and build checks only. It
does not share any production resources.

    bun install --frozen-lockfile
    npm run stage:check
    npm test
    npm run test:stage-runtime

The runtime test uses local workerd and SQLite with mocked Discord. It tests
owner-only authorization, single-use OAuth state, private drafts and media,
and publish/restore across new Worker instances. For local browser work,
run `npm run stage:local`.

### Enable owner sign-in

Register `https://apps.itschase.workers.dev/auth/callback` in the selected
Discord application's OAuth2 redirects. On the **apps** Worker, set
`DISCORD_CLIENT_ID`, `ADMIN_DISCORD_USER_ID` and `DISCORD_CLIENT_SECRET`
(the last one as a Cloudflare secret, never in the repo or chat).
`DISCORD_BOT_TOKEN` is optional for read-only guild inspection.
Without credentials, admin routes remain locked.

### Deploy to production

Build first, then deploy with `wrangler.production.jsonc` and `--keep-vars`.
That config uses declarative `exports`, preserving the existing
`BlockTokReportPublisher` class and adding a separate SQLite
`AppsSiteState` for the editor. Do not convert production back to
`migrations` or remove either export. Protect existing receiver bindings,
secret values. On first access, the existing allowlist is imported once from
`BLOCKTOK_AUTO_LOG_BUILDS` into `AppsSiteState`. Leave that variable in
place during migration and while the previous Worker remains a rollback
target. After import it has no effect on the running dashboard-backed policy.
If state is unavailable, the policy endpoint and automatic session intake
fail closed; manual reports do not depend on policy storage.

### BlockTok configuration

Open [Admin → BlockTok](https://apps.itschase.workers.dev/admin/blocktok).
Stable always follows the latest verified GitHub stable release. Preview can
follow GitHub, pin a verified preview tag, or pause update offers. Pinned
previews must have the expected uploaded assets and digests. No GitHub
release or tag is created or changed.

The latest verified stable build is eligible for automatic diagnostics by
default unless explicitly switched off. Previously enabled builds stay on
until disabled. The portal shows recent GitHub releases and known builds;
use the per-build switches instead of typing version pairs. The policy check
and intake use the same eligibility rules, and device opt-in is still required. Edit, review the diff, and save;
a stale copy cannot overwrite another saved change. The editor also links to
the public version check, preview feed, diagnostics readiness, and release
index. The activity panel shows one non-identifying version-check sample
per minute for the last 24 hours, not exact traffic counts. Use Newer/Older to browse. Samples expire automatically after 24 hours. Clients that query
GitHub directly are not affected by the dashboard's update settings.

After deploy, verify public homepage/assets, private admin route denial,
receiver publication readiness and the 1.2.75 policy and consent checks.
Retain the prior Worker version for recovery. Preserve all three Durable Object namespaces.

### Cloudflare Build Notifiers

[Configure Discord delivery](BUILD-NOTIFIERS.md) for all four Workers Builds event types.
Use the production/apps branch for automated Apps deployments. Preserve the four queue consumers in wrangler.production.jsonc.

## GitHub Management

Open /admin/github as the configured Discord owner. Use the Cloudflare runtime for local integration testing. The standalone Express shell has no persistent scheduler. The GITHUB_MANAGEMENT SQLite Durable Object owns the policy, history, candidate queue and wake-up alarm independently of notifications and BlockTok.

1. Register a private GitHub App for the repository owner. Set its homepage to the dashboard, disable webhooks and grant only Actions read and write plus automatic Metadata read access. Install it on selected repositories, initially itschase/BlockTok and itschase/ef-limited.
2. Set CLEANUP_APP_ID (numeric App ID), CLEANUP_INSTALLATION_ID (numeric installation ID from GitHub installation settings) and CLEANUP_PRIVATE_KEY (generated PEM with real or escaped newlines) as secrets on the apps Worker. Never use the issue publishing token. For local testing, use an ignored .dev.vars file and a separate test installation.
3. Check all in GitHub Management. Review eligible counts before enabling each daily policy under Actions Cleanup. The default is 03:00 America/New_York. The 02:00 hour is omitted because it disappears in spring. Changing retention requires a new scan. To add a repository, grant the app access on GitHub and select Add repository in Repositories.
4. Manual and scheduled cleanup scan again using a fixed UTC cutoff at job start. They permanently delete entire completed workflow runs, including logs and associated artifacts. Release assets and workflow definitions are outside scope. Stop prevents further deletions after an in-flight request. A job interrupted after GitHub deletes a run but before local confirmation may count it as skipped. Counts reflect confirmed deletions only.
5. For troubleshooting, review Activity Log. A failed job can be retried with a fresh scan. Rate limits with a retry time defer work automatically. Pause daily jobs before removing the installation. No key material is stored in job history.

Run npm test, npm run stage:check and npm run test:stage-runtime for offline and simulated GitHub coverage.
