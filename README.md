# itschase-apps

Shared services for itschase apps. The first service receives opt-in BlockTok diagnostic reports at `POST /api/blocktok/v1/reports` and lists them in the private `/blocktok/inbox/`.

Reports contain software versions and ordered tuples of relative time in milliseconds, event scope, event code, and a local operation number or zero. Schema 2 also records recognized technical evidence such as playback and window classes, renderer state, detector decisions, and foreground transitions. UI class and selector details must follow a bounded runtime symbol format. All other details must match the fixed vocabulary. The server rejects free text and unknown fields. Reports expire after seven days. BlockTok update metadata and downloads stay on GitHub.

Anyone can submit an opted-in report without credentials. Intake is limited using the Cloudflare edge IP for abuse prevention, with no IP field in stored reports. The separate review key can read the inbox using HTTP Basic with username `reviewer` or an Authorization bearer header. Store it outside the repository. Use HTTPS. Do not log report payloads or authentication headers.

The Worker uses a dedicated KV namespace bound as `REPORTS`, a rate limiter bound as `REPORT_LIMIT` (six requests per 60 seconds per edge IP), and the `REVIEW_KEY` secret. Deploy `worker.mjs` as an ES module with a current compatibility date and enable the Worker’s `workers.dev` route. Run the offline tests with `node --test worker.test.mjs`.

## Private GitHub tickets

A separate PRIVATE_TICKET_KEY authenticates the receipt-only queue at
/api/blocktok/v1/private-ticket-queue. When configured, new uploads produce queue
entries alongside the existing seven-day report. The queue key cannot read the
review inbox. The private GitHub issue links to the report; it does not retain a
copy of the report. No reports are backfilled.

## Optional arrival trigger

The existing GitHub schedule remains the fallback. When GITHUB_ISSUE_DISPATCH_TOKEN
is configured, the Worker also requests diagnostic-issues.yml on main as soon as
the ticket receipt has been stored. Use a fine-grained GitHub credential restricted
to itschase/BlockTok with Actions: write, stored as a Cloudflare secret. Do not use
the reviewer key, public queue key, or a general-purpose account token. The dispatch
never contains report data. Disabling or expiring the token leaves scheduled filing
in place.
