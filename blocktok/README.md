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
