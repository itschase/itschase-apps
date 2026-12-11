# itschase-apps

Shared services for itschase apps. The first service receives opt-in BlockTok diagnostic reports at `POST /api/blocktok/v1/reports` and lists them in the private `/blocktok/inbox/`.

Reports contain software versions and ordered tuples of relative time in milliseconds, event scope, event code, and a local operation number or zero. Schema 2 also records recognized technical evidence such as playback and window classes, renderer state, detector decisions, and foreground transitions. UI class and selector details must follow a bounded runtime symbol format. All other details must match the fixed vocabulary. The server rejects free text and unknown fields. Reports expire after seven days. Stable update metadata and all downloads stay on GitHub.

Anyone can submit an opted-in report without credentials. Intake is limited using the Cloudflare edge IP for abuse prevention, with no IP field in stored reports. The separate review key can read the inbox using HTTP Basic with username `reviewer` or an Authorization bearer header. Store it outside the repository. Use HTTPS. Do not log report payloads or authentication headers.

The Worker uses a dedicated KV namespace bound as `REPORTS`, a rate limiter bound as `REPORT_LIMIT` (six requests per 60 seconds per edge IP), and the `REVIEW_KEY` secret. Deploy `worker.mjs` as an ES module with a current compatibility date and enable the Worker’s `workers.dev` route. Run the offline tests with `node --test worker.test.mjs`.

## BlockTok preview update feed

`GET /api/blocktok/v1/update/preview` is an unauthenticated, read-only version check.
It returns `{"preview":null}` when no preview is offered. Set the optional
`BLOCKTOK_PREVIEW` Worker binding only after verifying the published preview assets.
Its JSON fields are `version`, `build` (positive integer), `binarySize`, `checksumSize`
(in bytes), and `sha256` (lowercase hash of the dylib). The endpoint constructs links
to the exact `v<version>-preview.<build>` GitHub tag; no arbitrary asset URLs are accepted.
Publish `BlockTok.dylib` and `SHA256.txt` on that tag. Never reuse a preview number.
Clear the binding to stop offering the preview. The feed does not install code.
