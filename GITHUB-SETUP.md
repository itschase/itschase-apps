# GitHub Management setup

Open [Settings](https://apps.itschase.workers.dev/admin/github?tab=settings) with the Discord owner account. Keep it open in a separate tab until you finish copying the secret. These instructions use the production Worker. No repo workflow file is required.

## 1. Register the app

Sign into GitHub as itschase and open [New GitHub App](https://github.com/settings/apps/new). For an existing app use [Developer settings → GitHub Apps](https://github.com/settings/apps) → Edit instead.

| GitHub field | Value |
| --- | --- |
| GitHub App name | itsChase Actions Manager (append a unique suffix if taken) |
| Description | Manage Actions retention for selected itschase repositories. |
| Homepage URL | https://apps.itschase.workers.dev/ |
| Redirect URI or Callback URL | Leave blank. Remove extra URI rows. The app authenticates as an installation and does not use GitHub user OAuth. |
| Allow wildcard matching | Off |
| Expire user authorization tokens | Keep on |
| Request user authorization (OAuth) during installation | Off |
| Enable Device Flow | Off |
| Setup URL | https://apps.itschase.workers.dev/github/setup |
| Redirect on update | On |
| Webhook → Active | On |
| Webhook URL | https://apps.itschase.workers.dev/api/github/webhook |
| Secret | Generate in Settings as described below |
| SSL verification | Enabled |
| Content type, if available | application/json |

The [Setup URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url) returns to Settings after installation or an access change. It ignores installation IDs passed in the URL. Do not enter the Discord sign-in callback in any GitHub field.

## 2. Generate the webhook secret

In step 4 of dashboard Settings, select **Generate secret → Copy** beside Webhook secret. Paste the value into GitHub’s Secret field. Click **Done copying** after saving. The Worker stores the random 32-byte secret in the GitHub Management Durable Object. You do not need to set another Worker variable. The secret cannot be retrieved after leaving the page. Clear the clipboard after use.

If the value is lost, select **Replace secret**, confirm, and immediately paste the replacement into GitHub App → General → Webhook → Secret and save. Replacement invalidates the previous value. The endpoint [checks GitHub’s SHA-256 signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) against the exact request bytes. It stores the last receipt time and event category only. No delivery can change a policy or delete a run.

## 3. Set permissions

- Under Repository permissions select **Actions → Read and write**. Metadata stays read-only. Leave Contents, Workflows, Administration and all remaining permissions at No access.
- Leave organization, account and enterprise permissions at No access.
- Subscribe to events — leave all optional events unchecked, including Installation target, Meta and Security advisory.
- Choose **Only on this account** for itschase and click **Create GitHub App**. For an existing app save changes and approve any pending permission updates on the installation.

## 4. Install and collect credentials

1. On the app’s General page copy the numeric App ID. Skip Client ID and client secrets.
2. Under Private keys select **Generate a private key**. Keep the downloaded PEM in secure storage. Never share it in chat, add it to the repository or use it as a webhook secret.
3. Choose **Install App → Install** beside itschase → **Only select repositories**. Choose BlockTok and ef-limited and confirm Install. You should return to the dashboard.
4. Go to [Installed GitHub Apps](https://github.com/settings/installations) → Configure next to your app. Copy the numeric segment after /settings/installations/ from the address bar.

## 5. Configure the Worker

Open [Cloudflare](https://dash.cloudflare.com/) → your account → Workers & Pages → apps → Settings → Variables and Secrets → Add. Use the production environment and type **Secret** for all three.

| Name | Value |
| --- | --- |
| CLEANUP_APP_ID | Numeric App ID from General |
| CLEANUP_INSTALLATION_ID | Numeric installation ID from Configure |
| CLEANUP_PRIVATE_KEY | Open the PEM as text and paste the complete contents, including BEGIN and END lines and all intervening line breaks |

Save and deploy. Preserve all existing bindings. To rotate the private key, generate a new key, update the Worker secret and verify the connection before revoking the old key. The webhook secret remains separate.

## 6. Verify without deleting

1. In Settings select **Refresh credentials → Test connection**. Confirm both repos appear as accessible. This reads installation access without modifying runs.
2. In GitHub App settings open **Advanced → Recent Deliveries**. Inspect the ping. Expect HTTP 204. In dashboard Settings choose **Refresh status** to see the last verified event. Visiting the webhook URL in a browser returns 405 because it accepts POST only.
3. Choose **Check all**. Review scanned and eligible counts under Activity Log. Leave automation paused until ready. The webhook is for verification only. A successful ping alone says nothing about repository access.
4. If desired later, open Actions Cleanup and enable each repository individually. Seven days means more than 168 hours since creation and a completed status. Cleanup permanently removes run history, logs and artifacts. The default daily time is 03:00 America/New_York. Manual cleanup also requires confirmation.
5. To add a future repo, edit repository access under Installed GitHub Apps → Configure, save, then choose Repositories → Add repository in the dashboard. New policies start paused.

## Troubleshooting

- **Webhook 401** — verify the exact webhook URL and matching secret. If necessary replace the secret, save in GitHub and redeliver the ping. **413** means the payload exceeded 1 MiB. Disable unrelated event subscriptions.
- **Credentials missing** — verify the three case-sensitive names, production Worker and deployment status. Refresh the page.
- **Connection failed** — check the two numeric IDs, the full PEM, Actions write permission and approval of any changes. Check whether the installation is suspended.
- **403 or 404 during scanning** — verify installation access to the repository, approved Actions permissions and the current repository name. Review Activity Log for rate-limit retries.
- **Enable button disabled** — wait for a successful scan at the current retention period. Changing retention requires a new check.

See [GitHub’s registration guide](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) and [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
