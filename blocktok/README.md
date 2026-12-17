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

## Local manifest rehearsal

This is a separate synthetic-only Worker, not an Apps production route. It uses isolated local R2, D1 and a Durable Object to coordinate the daily trigger (04:15 UTC) and authenticated run-now. Do not deploy its Wrangler configuration. See the [BlockTok spec](https://github.com/itschase/BlockTok/blob/main/docs/blocktok-storing-known-accounts.md#implementation-checkpoint).

With the locked development dependencies installed:

```sh
npm run test:blocktok-manifest
npm run test:blocktok-manifest-stage
```

The stage script bundles without deploying and applies test migrations to disposable local bindings. The fixture takes only synthetic `fixture_` names and separate ingress/run credentials. A sealed daily snapshot pins its part digests and excludes late arrivals. The run receipt and changed catalog rows commit together in D1. If R2 marker writes are interrupted afterward, the next attempt uses that receipt to finish the markers without applying the catalog update twice. Raw inputs are not deleted.

The local runner now checkpoints validated input in private, immutable R2 spill files. Each preparation step reads at most 32 parts or 2 MiB. A run-now call returns HTTP 202 when another step is needed; the Durable Object alarm resumes the same frozen window. No canonical D1 write occurs until all selected parts have passed revalidation and the compact observations have been deduplicated across all spills. Catalog updates and the receipt still commit together, with processed markers written afterward in resumable groups.

Remaining pilot guards: 20,000 listed objects per window, 512 spill objects, and 300,000 distinct candidates for the final in-memory merge. A guard failure leaves input recoverable; these are staging limits, not verified hosted capacity. Hosted operation and retention budgets, operator quarantine, the iOS default upload path and production enablement remain separate.

### Signed policy rehearsal

The isolated Worker mirrors the public-facing route names for protocol testing, but issuance is private: `GET /api/blocktok/v1/policy` requires the separate `MANIFEST_STAGE_ISSUER_KEY` and the exact version/preview pair configured in `MANIFEST_STAGE_CLIENT_VERSION` and `MANIFEST_STAGE_CLIENT_PREVIEW`. It signs the exact policy bytes with a P-256 JWK supplied in `MANIFEST_STAGE_SIGNING_JWK`. A separate 32-byte Base64url `MANIFEST_STAGE_CAPABILITY_KEY` mints five-minute, staging-audience intake grants (never use the issuer, run, or raw-fixture key as a device grant). Neither private key is committed or used in production. The local integration test supplies ephemeral keys and generates only fixture records.

The policy capability authorizes `POST /api/blocktok/v1/manifest/parts` for synthetic `fixture_` accounts; intake still checks the body digest and receipts and performs zero D1 writes. In the integration test, the canonical origin in the signed response is routed through the local runtime only. This does not mount the canonical hostname on a hosted Worker or let a physical iPhone obtain a grant. A hosted phone test still needs separately authorized enrollment and private staging bindings.
