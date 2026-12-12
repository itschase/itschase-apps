# itschase-apps

Shared services for itschase apps. The first service receives opt-in BlockTok diagnostic reports at `POST /api/blocktok/v1/reports` and lists them in the private `/blocktok/inbox/`.

Reports contain software versions and ordered tuples of relative time in milliseconds, event scope, event code, and a local operation number or zero. Schema 2 also records recognized technical evidence such as playback and window classes, renderer state, detector decisions, and foreground transitions. UI class and selector details must follow a bounded runtime symbol format. All other details must match the fixed vocabulary. The server rejects free text and unknown fields. Reports expire after seven days. Stable update metadata and downloads stay on GitHub.

Anyone can submit an opted-in report without credentials. Intake is limited using the Cloudflare edge IP for abuse prevention, with no IP field in stored reports. The separate review key can read the inbox using HTTP Basic with username `reviewer` or an Authorization bearer header. Store it outside the repository. Use HTTPS. Do not log report payloads or authentication headers.

The Worker uses a dedicated KV namespace bound as `REPORTS`, a rate limiter bound as `REPORT_LIMIT` (six requests per 60 seconds per edge IP), and the `REVIEW_KEY` secret. Deploy `worker.mjs` as an ES module with a current compatibility date and enable the Worker’s `workers.dev` route. Run the offline tests with `node --test worker.test.mjs`.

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

`GET /api/blocktok/v1/update/preview` is a public, read-only compatibility route for older previews. It looks for the latest published `vMAJOR.MINOR.PATCH-preview.BUILD` prerelease in the fixed BlockTok GitHub repository and verifies the official release page, the exact two asset URLs, uploaded state, size bounds, and SHA-256 digests. The response matches the existing preview client: `{preview:null}` if GitHub returned a valid list without a preview, or `{preview:{...}}` for a verified candidate. Upstream errors and invalid candidates return 503; only successful responses are edge-cached for two minutes. No diagnostics, storage bindings, or downloads pass through this route.
