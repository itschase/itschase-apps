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

Pilot bounds are 200 parts, 8 MiB of input per date window, and 20,000 listed objects. Deferred input remains in R2; a single logical batch larger than a whole window cannot be processed by this runner yet. Large-backlog spill, operator quarantine and retention, hosted bindings, client authorization, device capture and admin controls remain separate work.
