# itschase-apps

Shared services for itschase apps. The first service receives opt-in BlockTok diagnostic reports at `POST /api/blocktok/v1/reports` and lists them in the private `/blocktok/inbox/`.

Reports contain software versions and ordered tuples of relative time in milliseconds, event scope, event code, and a local operation number or zero. The server accepts only a fixed vocabulary and rejects free text and unknown fields. Reports expire after seven days. BlockTok update metadata and downloads stay on GitHub.

The reporter invite can submit only. The separate review key can read the inbox using HTTP Basic with username `reviewer` or an Authorization bearer header. Store both credentials outside the repository and rotate them independently. Use HTTPS. Keep the invite limited to testers. Do not log report payloads or authentication headers.

The Worker uses a dedicated KV namespace bound as `REPORTS` and two Worker secrets, `REPORT_INVITE` and `REVIEW_KEY`. Deploy `worker.mjs` as an ES module with a current compatibility date and enable the Worker’s `workers.dev` route. Run the offline tests with `node --test worker.test.mjs`.
