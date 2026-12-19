# BlockTok integration in Apps

This folder contains the Apps-side receiver, build policy, and owner tools. The iPhone tweak is maintained in [itschase/BlockTok](https://github.com/itschase/BlockTok).

| Folder | Responsibility |
| --- | --- |
| runtime | HTTP receiver, report validation, and durable publication implementation |
| server | Local receiver bridge and version sample storage helpers |
| shared | Version pairs, release channels, policy and audit types |
| ui | Owner console and recent version checks |
| tests | Schema 3 intake and publication regression tests |

The Worker still enters through the root configuration. Public URLs, Worker and Durable Object names, state bindings, and diagnostic policies are unchanged. Run npm test and npm run stage:check from the repository root before promotion.

## Owner console

Open [BlockTok in Apps](https://apps.itschase.workers.dev/admin/blocktok). Overview contains the automatic diagnostic uploads controls. The other tabs separate receiver status, sampled version checks, configuration history, and settings. Configuration groups the existing service links, verified release channels, and app update settings. Draft changes stay in place between tabs and still require review before saving.

The owner-only status response distinguishes the live diagnostic receiver from creator username intake. The intended creator route is `POST /api/blocktok/v1/manifest/parts`. It is not mounted in production, and the console does not show synthetic staging records as live traffic. The [catalog spec](https://github.com/itschase/BlockTok/blob/main/docs/blocktok-storing-known-accounts.md) covers the remaining enrollment and rollout gates.

### v3 GitHub publication windows

The first new batch for a BlockTok submission/session starts its own 30-minute window. Additional accepted batches for that same session which reach Apps before the window closes append to its log without moving the deadline. The first successful window opens a short GitHub issue. Each later window contributes one short comment to that same issue. The Apps **BlockTok → Receivers** panel shows the number of pending issue posts, total pending diagnostic batches, and the next scheduled attempt. **Post oldest window now** closes and files the earliest pending window early when no GitHub retry backoff applies.

GitHub posts contain only aggregate counts and a link to the full downloadable .log. The download is protected by the Apps admin session and uses the existing seven-day intake retention. The public GitHub issue does not contain the report data or a credential-bearing URL. The file contains all validated report content actually received for that window, not events omitted or trimmed by the phone. Older v1 routes are unaffected.

BlockTok 1.3.5 requires a real issue number before it clears a batch or reports success. Before an issue/comment is confirmed, the v3 route retains the batch and returns a retry response. Automatic outbox sends are serialized in that client, so a later batch from the same installation generally cannot reach Apps while a previous batch is awaiting its receipt. There is no claim that the Worker can combine reports still held on a phone. No missing result is treated as permission to create a duplicate GitHub post.

### Durable upload receipts

A client may explicitly opt into the stored acknowledgment contract on POST to the v3 receiver with X-BlockTok-Diagnostic-Ack: stored-v1. Only after the validated body is stored privately and the session's accepted sequence cursor is durable, a matching response may be HTTP 202 with the accepted, sequence, digest and rows fields. This does not assert there is a GitHub issue. Repeating the same digest is safe, and accepted sequence advances independently of GitHub. Unknown acknowledgement modes are rejected. When private windows are disabled, stored acknowledgement requests fail closed instead of taking the legacy public-body publication path.

An opting-in client can send the next batch immediately after the 202. A sealed or due window does not have its deadline extended; the next arrival starts a new window with its own deadline. A subsequent window does not publish until its predecessor is reconciled, so it always posts to the same issue. Old clients that omit the header still wait for a GitHub publication receipt. Automatic upload eligibility still uses the exact per-build policy and requires consent.

Logs acknowledged as stored remain private until publication; afterward their download expires after seven days. A staged log that failed to acquire a durable receipt is not promised indefinite storage. The Apps owner-only receiver UI and public summary wording are unchanged.

### Legacy public opt-in in a window

A new window can include a complete fenced transcript only if every included batch was accepted as the original, explicitly public schema-v3 BlockTok 1.3.5 format, without an opt-in stored acknowledgement. The transcript uses the legacy renderer's validated fields and excludes all private storage identifiers or request metadata. It is in the same single issue or comment as the summary. Versions other than 1.3.5, existing windows without recorded eligibility, mixed privacy modes, missing or inconsistent report data, and bodies that exceed the GitHub byte budget all keep the authenticated download with no partial public transcript.

### Disclosed public inline diagnostics for 1.4.0

An opting-in 1.4.0 client can request public inline publication by explicitly supplying both BlockTok-Publication: github-inline-v1 and X-BlockTok-Diagnostic-Ack: stored-v1. Origin restrictions, schema validation, and the exact approved build and consent checks for automatic diagnostics still apply. A verified storage receipt stays independent of GitHub availability. The grant is fixed when each batch is first accepted and is not upgraded by retries. If any batch in a window did not use the same public mode, or if any validated data is missing or too large for one GitHub body, the complete log stays at its authenticated private download. Existing private 1.4.0 windows are unchanged.
