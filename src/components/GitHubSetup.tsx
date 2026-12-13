import { useState, type ReactNode } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { apiJson } from "@/lib/api";
import type { Dashboard, Repository } from "@shared/github";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-foreground underline underline-offset-4"
    >
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}
function CopyField({
  name,
  value,
  hidden = false,
}: {
  name: string;
  value: string;
  hidden?: boolean;
}) {
  const [message, setMessage] = useState("");
  const [visible, show] = useState(false);
  return (
    <div className="space-y-1">
      <label className="font-medium text-foreground" htmlFor={name}>
        {name}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={name}
          type={hidden && !visible ? "password" : "text"}
          readOnly
          value={value}
          autoComplete="off"
          onFocus={(e) => e.target.select()}
          className="min-w-0 flex-1 rounded-md border border-border bg-background p-2 font-mono text-xs text-foreground"
        />
        {hidden && (
          <Button size="sm" variant="ghost" onClick={() => show(!visible)}>
            {visible ? "Hide" : "Show"}
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          aria-label={"Copy " + name}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setMessage("Copied");
            } catch {
              setMessage("Select the value and copy it manually.");
            }
          }}
        >
          <Copy className="size-3" />
          Copy
        </Button>
      </div>
      <span role="status" className="text-xs">
        {message}
      </span>
    </div>
  );
}
function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 border-t border-border py-5">
      <h3 className="flex items-center gap-3 text-base font-medium text-foreground">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-xs">
          {n}
        </span>
        {title}
      </h3>
      <div className="space-y-3 sm:pl-9">{children}</div>
    </section>
  );
}
function Fields({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y divide-border rounded-lg border border-border bg-card px-4">
      {rows.map(([name, value]) => (
        <div key={name} className="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
          <dt className="break-words font-medium text-foreground">{name}</dt>
          <dd className="break-words sm:col-span-2">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
const send = <T,>(body: object) =>
  apiJson<T>("/api/admin/github", {
    method: "POST",
    body: JSON.stringify(body),
  });
export function GitHubSetup({
  data,
  update,
  refresh,
}: {
  data: Dashboard;
  update: (value: Dashboard["webhook"]) => void;
  refresh: () => void;
}) {
  const [secret, setSecret] = useState<{ value: string; version: string }>();
  const [rotate, setRotate] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [test, result] = useState("");
  const origin = location.origin;
  const hook = data.webhook;
  async function generate() {
    setRotate(false);
    setWorking(true);
    setError("");
    try {
      const response = await send<{
        secret: string;
        webhook: NonNullable<Dashboard["webhook"]>;
      }>({ action: "generateWebhook", previous: hook?.version ?? null });
      setSecret({ value: response.secret, version: response.webhook.version });
      update(response.webhook);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create secret.");
    } finally {
      setWorking(false);
    }
  }
  async function check() {
    setWorking(true);
    result("");
    try {
      const { available } = await send<{ available: Repository[] }>({
        action: "discover",
      });
      const missing = data.repos.filter(
        (r) => !available.some((a) => a.id === r.id),
      );
      result(
        "Connected to " +
          available.length +
          " available repositories. " +
          (missing.length
            ? "Missing access to " + missing.map((r) => r.name).join(", ")
            : "All managed repositories are accessible."),
      );
    } catch {
      result(
        "Connection failed. Check the numeric IDs, complete PEM, installation access and approved Actions permissions.",
      );
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="break-words text-pretty leading-6 text-muted-foreground">
      <header className="space-y-3 pb-5">
        <h2 className="text-lg font-semibold text-foreground">
          GitHub App setup
        </h2>
        <p>
          Register one private app for itschase. Keep this page open while
          filling out GitHub’s form. Existing app owners can edit the same
          fields under General.
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="https://github.com/settings/apps/new">
            Register a GitHub App
          </Link>
          <Link href="https://github.com/settings/apps">
            Edit an existing app
          </Link>
        </div>
        <p className="text-xs">
          Credentials ·{" "}
          {data.configured ? "Configured" : "Missing or incomplete"} &nbsp;
          Webhook ·{" "}
          {hook?.received
            ? "Verified"
            : hook
              ? "Waiting for delivery"
              : "No secret yet"}
        </p>
      </header>
      <Step n={1} title="Name and homepage">
        <CopyField name="GitHub App name" value="itsChase Actions Manager" />
        <p>
          If the name is taken, add a unique suffix. For the optional
          description, use “Manage Actions retention for selected itschase
          repositories.”
        </p>
        <CopyField name="Homepage URL" value={origin + "/"} />
      </Step>
      <Step n={2} title="Identifying and authorizing users">
        <p>
          The dashboard signs you in through Discord. GitHub API calls use the
          installed app’s private key.
        </p>
        <Fields
          rows={[
            [
              "Redirect URI / Callback URL",
              "Leave blank. Remove any extra URI rows. No GitHub user OAuth callback is needed.",
            ],
            ["Allow wildcard matching", "Off"],
            [
              "Expire user authorization tokens",
              "Leave on. This integration does not request user tokens.",
            ],
            ["Request user authorization (OAuth) during installation", "Off"],
            ["Enable Device Flow", "Off"],
          ]}
        />
      </Step>
      <Step n={3} title="Post installation">
        <CopyField name="Setup URL" value={origin + "/github/setup"} />
        <p>
          Turn on <strong>Redirect on update</strong>. GitHub will return you to
          these settings after installation or repository access changes. Sign
          in with Discord again if prompted.
        </p>
      </Step>
      <Step n={4} title="Webhook">
        <p>
          Check <strong>Active</strong>. Paste this HTTPS address and keep SSL
          verification enabled. If offered a content type, select
          application/json.
        </p>
        <CopyField name="Webhook URL" value={origin + "/api/github/webhook"} />
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          <p>
            Generate the secret here first, then copy it into GitHub’s{" "}
            <strong>Secret</strong> field. The dashboard stores it
            automatically. You can only copy it during this visit.
          </p>
          {secret && secret.version === hook?.version && (
            <>
              <CopyField
                key={secret.version}
                name="Webhook secret"
                value={secret.value}
                hidden
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSecret(undefined)}
              >
                Done copying
              </Button>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={hook ? "secondary" : "default"}
              disabled={working}
              onClick={() => (hook ? setRotate(true) : generate())}
            >
              {hook ? "Replace secret" : "Generate secret"}
            </Button>
            <Button size="sm" variant="outline" onClick={refresh}>
              Refresh status
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-amber-300">
              {error}
            </p>
          )}
          <p role="status">
            {hook?.received
              ? "Last verified delivery · " +
                hook.event +
                " · " +
                new Date(hook.received).toLocaleString()
              : hook
                ? "Waiting for GitHub’s first signed delivery. Finish creating the app, then refresh status."
                : "No secret generated yet."}
          </p>
        </div>
        <p>
          Signed deliveries verify connectivity only. They never start a scan or
          delete runs. If you lose the value, replace it here and update the
          app’s webhook secret immediately.
        </p>
      </Step>
      <Step n={5} title="Permissions and events">
        <Fields
          rows={[
            [
              "Repository permissions → Actions",
              "Read and write. This allows listing and deleting workflow runs.",
            ],
            ["Metadata", "Read-only. GitHub grants this automatically."],
            [
              "All other repository permissions",
              "No access. Leave Contents, Workflows and Administration off.",
            ],
            [
              "Organization, account and enterprise permissions",
              "No access for every setting.",
            ],
            [
              "Subscribe to events",
              "Leave every optional box unchecked. GitHub sends a ping automatically when the webhook is created.",
            ],
            [
              "Where can this GitHub App be installed?",
              "Only on this account (itschase).",
            ],
          ]}
        />
        <p>
          Choose <strong>Create GitHub App</strong> or save changes. For an
          existing installation, approve any pending permission changes.
        </p>
      </Step>
      <Step n={6} title="Get the IDs and private key">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            In{" "}
            <Link href="https://github.com/settings/apps">
              Developer settings → GitHub Apps
            </Link>
            , open the app’s General page. Copy the numeric{" "}
            <strong>App ID</strong>. Leave Client ID and client secrets unused.
          </li>
          <li>
            Under <strong>Private keys</strong>, choose{" "}
            <strong>Generate a private key</strong>. Store the downloaded .pem
            securely. Never paste it into chat, a repository or the webhook
            field.
          </li>
          <li>
            Choose <strong>Install App → Install</strong> beside itschase. Pick{" "}
            <strong>Only select repositories</strong>, select BlockTok and
            ef-limited, then click Install.
          </li>
          <li>
            Open{" "}
            <Link href="https://github.com/settings/installations">
              Installed GitHub Apps
            </Link>{" "}
            and select Configure beside the app. The digits after{" "}
            <code>/settings/installations/</code> in the address bar are the{" "}
            <strong>Installation ID</strong>.
          </li>
        </ol>
      </Step>
      <Step n={7} title="Store the credentials in Cloudflare">
        <p>
          Open the{" "}
          <Link href="https://dash.cloudflare.com/">Cloudflare dashboard</Link>.
          Choose your account → Workers &amp; Pages → <strong>apps</strong> →
          Settings → Variables and Secrets → Add. In production, choose{" "}
          <strong>Secret</strong> for each entry.
        </p>
        <Fields
          rows={[
            ["CLEANUP_APP_ID", "Numeric App ID from General."],
            [
              "CLEANUP_INSTALLATION_ID",
              "Numeric installation ID from Configure.",
            ],
            [
              "CLEANUP_PRIVATE_KEY",
              "Open the .pem in a text editor. Paste the complete text with both BEGIN and END lines and all line breaks.",
            ],
          ]}
        />
        <p>
          Save and deploy the secrets. Leave the existing Worker bindings
          intact. There is no fourth webhook variable. Return here and refresh
          once the deployment completes.
        </p>
      </Step>
      <Step n={8} title="Verify before enabling cleanup">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={refresh} variant="outline">
            Refresh credentials
          </Button>
          <Button
            size="sm"
            disabled={working || !data.configured}
            onClick={check}
          >
            Test connection
          </Button>
        </div>
        {test && (
          <p role="status" className="text-foreground">
            {test}
          </p>
        )}
        <p>
          Test connection lists accessible repositories without changing them.
          In GitHub’s app settings, open Advanced → Recent Deliveries. A signed
          ping should return 204. For a 401, check the URL and secret, save the
          changes and redeliver the ping.
        </p>
        <p>
          Choose <strong>Check all</strong> and review Activity Log. A 403
          usually means Actions access is missing or pending approval. For a
          404, check the selected repositories and installation ID.
        </p>
        <p>
          Automation stays paused until you choose{" "}
          <strong>Enable daily cleanup</strong> under Actions Cleanup for each
          repository. The default is 7 days at 03:00 Eastern. Cleanup
          permanently removes eligible completed runs, logs and artifacts.
        </p>
        <p>
          For another repository, grant it access in Installed GitHub Apps →
          Configure, then choose Repositories → Add repository here.
        </p>
      </Step>
      <Dialog open={rotate} onOpenChange={setRotate}>
        <DialogContent role="alertdialog">
          <DialogTitle>Replace webhook secret?</DialogTitle>
          <DialogDescription>
            The current secret will stop working immediately. Copy the
            replacement into GitHub and save to resume verified deliveries.
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRotate(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={generate}>
              Replace secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
