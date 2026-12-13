import { useState, useEffect, useRef } from "react";
import { GitBranch, Plus, CalendarClock } from "lucide-react";
import type {
  Dashboard,
  Job,
  Managed,
  Policy,
  Repository,
} from "@shared/github";
import { apiJson } from "@/lib/api";
import { useAdminTab } from "@/lib/adminTabs";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";

const tabs = [
  "Overview",
  "Repositories",
  "Actions Cleanup",
  "Activity Log",
  "Settings",
] as const;
const endpoint = "/api/admin/github";
const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const field =
  "mt-2 block w-full rounded-md border border-border bg-secondary p-2 text-foreground";
const post = <T,>(body: object) =>
  apiJson<T>(endpoint, { method: "POST", body: JSON.stringify(body) });

function History({ jobs }: { jobs: Job[] }) {
  return (
    <div className="divide-y divide-border">
      {jobs.map((j) => (
        <details key={j.id} className="py-3">
          <summary className="cursor-pointer">
            <span className="font-medium">{j.name}</span> · {j.type} ·{" "}
            {when(j.started)}
            <span
              className={cn(
                "mt-1 block pl-4 text-xs",
                j.status === "Failed" || j.status === "Partial"
                  ? "text-amber-300"
                  : "text-muted-foreground",
              )}
            >
              {j.status} · {j.scanned.toLocaleString()} scanned ·{" "}
              {j.eligible.toLocaleString()} eligible ·{" "}
              {j.deleted.toLocaleString()} deleted · {j.failed} failed
            </span>
          </summary>
          <div className="mt-3 space-y-1 pl-4 text-xs text-muted-foreground">
            <p>
              Created before {when(j.cutoff)} ·{" "}
              {j.scanned - j.eligible + j.skipped} protected or skipped
            </p>
            <p>
              {j.ended
                ? "Finished " +
                  when(j.ended) +
                  " · " +
                  Math.ceil((j.ended - j.started) / 1000) +
                  " seconds"
                : "In progress"}
            </p>
            {j.errors.map((e, i) => (
              <p key={i} className="text-amber-300">
                {e}
              </p>
            ))}
          </div>
        </details>
      ))}
      {!jobs.length && (
        <p className="py-4 text-muted-foreground">
          Check a repository to see the first scan here.
        </p>
      )}
    </div>
  );
}
function PolicyForm({
  value,
  save,
  disabled,
}: {
  value: Policy;
  save: (policy: Policy) => void;
  disabled: boolean;
}) {
  const [days, setDays] = useState(String(value.days));
  const [hour, setHour] = useState(value.hour);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          days: Number(days),
          hour,
          enabled: value.enabled && Number(days) === value.days,
        });
      }}
    >
      <label>
        Keep runs for (days)
        <input
          className={field}
          type="number"
          min="1"
          max="365"
          required
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </label>
      <label>
        Daily time (Eastern)
        <select
          className={field}
          value={hour}
          onChange={(e) => setHour(Number(e.target.value))}
        >
          {Array.from({ length: 24 }, (_, i) => i)
            .filter((i) => i !== 2)
            .map((i) => (
              <option key={i} value={i}>
                {String(i).padStart(2, "0")}:00
              </option>
            ))}
        </select>
      </label>
      <Button disabled={disabled} variant="secondary">
        Save policy
      </Button>
      {Number(days) !== value.days && (
        <p className="w-full text-xs text-amber-300">
          Changing retention pauses automation until you check and enable it
          again.
        </p>
      )}
    </form>
  );
}
export function GitHubManagement() {
  const [tab, select] = useAdminTab("github", tabs);
  const [data, setData] = useState<Dashboard>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<Repository[]>([]);
  const [older, setOlder] = useState<Job[]>([]);
  const [confirm, setConfirm] = useState<{ id: number; enable?: Managed }>();
  const serial = useRef(0);
  async function run(action = "read", args: object = {}) {
    const seq = ++serial.current;
    if (action !== "read") setBusy(true);
    setError("");
    try {
      if (action === "discover") {
        const result = await post<{ available: Repository[] }>({ action });
        setAvailable(result.available);
        if (!result.available.length)
          setError("No active repositories granted to this installation.");
      } else if (action === "older") {
        const result = await post<{ jobs: Job[] }>({ action, ...args });
        setOlder((old) => [...old, ...result.jobs]);
        if (!result.jobs.length) setError("All activity has been loaded.");
      } else {
        const result = await (action === "read"
          ? apiJson<Dashboard>(endpoint)
          : post<Dashboard>({ action, ...args }));
        if (seq === serial.current) setData(result);
      }
    } catch (e) {
      if (seq === serial.current)
        setError(
          e instanceof Error ? e.message : "Could not load GitHub Management.",
        );
    } finally {
      if (action !== "read") setBusy(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  const active = data?.jobs.some((j) => !j.ended);
  useEffect(() => {
    if (busy || !data) return;
    const timer = setInterval(() => void run(), active ? 3000 : 60000);
    return () => clearInterval(timer);
  }, [active, busy, !!data]);
  if (!data)
    return error ? (
      <div role="alert">
        {error} <Button onClick={() => run()}>Retry</Button>
      </div>
    ) : (
      <div
        aria-label="Loading GitHub Management"
        className="h-52 rounded-lg bg-card"
      />
    );
  const { repos, jobs, configured } = data;
  const max = Math.max(1, ...data.daily.map((d) => d.count));
  const log = [...new Map([...jobs, ...older].map((j) => [j.id, j])).values()];
  const automation = repos.filter((r) => r.enabled).length;
  const targets = repos.filter((r) => !confirm?.id || r.id === confirm.id);
  const tools = (id: number, checked: boolean, blocked: boolean) => (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="secondary"
        disabled={!configured || busy || blocked}
        onClick={() => run("check", { id })}
      >
        {id ? "Check now" : "Check all"}
      </Button>
      <Button
        size="sm"
        disabled={!configured || busy || blocked || !checked}
        onClick={() => setConfirm({ id })}
      >
        {id ? "Clean up now" : "Clean up all"}
      </Button>
    </div>
  );
  return (
    <section className="space-y-6 text-sm tabular-nums">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-balance text-2xl font-semibold">
            GitHub Management
          </h1>
          <p className="mt-1 text-muted-foreground">
            {automation} of {repos.length} repositories on daily cleanup
          </p>
        </div>
        {tools(
          0,
          repos.every((r) => r.checked),
          !!active,
        )}
      </header>
      <Tabs value={tab} onValueChange={(v) => select(v as typeof tab)}>
        <div className="overflow-x-auto">
          <TabsList
            className="h-auto flex-wrap justify-start"
            aria-label="GitHub Management"
          >
            {tabs.map((t) => (
              <TabsTrigger value={t} key={t}>
                {t}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {error && (
          <p role="alert" className="my-4 text-amber-300">
            {error}
          </p>
        )}
        {!configured && tab !== "Settings" && (
          <div className="my-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
            <p>Connect the GitHub App to check runs and enable cleanup.</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => select("Settings")}
            >
              View setup
            </Button>
          </div>
        )}
        {tabs.map((t) => (
          <TabsContent key={t} value={t} className="mt-6 space-y-6">
            {t === "Overview" && (
              <div className="rounded-lg border border-border bg-card p-5">
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <p className="text-muted-foreground">
                      Runs deleted · Last 30 days
                    </p>
                    <p className="mt-1 text-3xl font-semibold">
                      {data.daily
                        .reduce((n, d) => n + d.count, 0)
                        .toLocaleString()}
                    </p>
                  </div>
                  <span className="text-muted-foreground">
                    {data.total.toLocaleString()} all time
                  </span>
                </div>
                <div className="mt-5 flex h-16 items-end gap-1">
                  {Array.from({ length: 30 }, (_, i) => {
                    const day = new Date(Date.now() - (29 - i) * 86400000)
                      .toISOString()
                      .slice(0, 10);
                    const n = data.daily.find((d) => d.day === day)?.count ?? 0;
                    return (
                      <div
                        key={day}
                        title={day + " · " + n + " deleted"}
                        className={cn(
                          "min-h-1 flex-1 rounded-sm",
                          n ? "bg-emerald-400" : "bg-neutral-700",
                        )}
                        style={{ height: (n / max) * 100 + "%" }}
                      />
                    );
                  })}
                </div>
                <div className="mt-2 flex justify-between text-xs text-muted-foreground">
                  <span>29 days ago</span>
                  <span>Today · UTC</span>
                </div>
              </div>
            )}
            {t === "Repositories" && (
              <div className="space-y-3">
                <Button
                  disabled={busy || !configured}
                  onClick={() => run("discover")}
                >
                  <Plus className="size-4" />
                  Add repository
                </Button>
                {available.length > 0 && (
                  <div className="space-y-2">
                    <p>
                      Choose a repository to add and scan. Automation starts
                      paused.
                    </p>
                    {available.map((r) => (
                      <Button
                        key={r.id}
                        variant="outline"
                        size="sm"
                        className="mr-2"
                        disabled={busy || repos.some((p) => p.id === r.id)}
                        onClick={() => run("add", { id: r.id })}
                      >
                        {r.name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {t === "Actions Cleanup" && (
              <p className="text-pretty text-muted-foreground">
                Only completed runs older than the retention period qualify.
                Check first, then enable daily cleanup. A changed retention
                period needs a new check.
              </p>
            )}
            {t !== "Settings" && t !== "Activity Log" && (
              <div className="divide-y divide-border border-y border-border">
                {repos.map((r) => {
                  const j = jobs.find((x) => x.repo === r.id);
                  const running = j && !j.ended;
                  return (
                    <article key={r.id} className="space-y-4 py-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="flex items-center gap-2 break-all font-medium">
                            <GitBranch className="size-4 shrink-0 text-muted-foreground" />
                            {r.name}
                          </h2>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {r.days} days ·{" "}
                            {r.enabled
                              ? "Next cleanup " + when(r.next)
                              : "Paused"}{" "}
                            ·{" "}
                            {j
                              ? j.status +
                                " · " +
                                j.scanned +
                                " scanned · " +
                                j.eligible +
                                " eligible · " +
                                j.deleted +
                                " deleted"
                              : "Awaiting first check"}
                          </p>
                        </div>
                        {running ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => run("stop", { id: r.id })}
                          >
                            Stop {j.type}
                          </Button>
                        ) : (
                          tools(r.id, r.checked, false)
                        )}
                      </div>
                      {running && (
                        <div role="status">
                          <progress
                            aria-label={j.status}
                            className="w-full accent-emerald-400"
                            max={j.eligible || 1}
                            value={
                              j.status === "Scanning"
                                ? undefined
                                : j.deleted + j.failed + j.skipped
                            }
                          />
                          {j.retry > Date.now() && (
                            <p>Waiting for GitHub until {when(j.retry)}</p>
                          )}
                        </div>
                      )}
                      {t === "Actions Cleanup" && (
                        <div className="flex flex-wrap items-end justify-between gap-4 rounded-lg border border-border bg-card p-4">
                          <PolicyForm
                            key={r.days + "-" + r.hour}
                            disabled={busy || !!running}
                            value={r}
                            save={(p) => run("policy", { ...p, id: r.id })}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={
                              busy ||
                              !!running ||
                              (!r.enabled && (!configured || !r.checked))
                            }
                            onClick={() =>
                              r.enabled
                                ? run("policy", { ...r, enabled: false })
                                : setConfirm({ id: r.id, enable: r })
                            }
                          >
                            <CalendarClock className="size-4" />
                            {r.enabled
                              ? "Pause automation"
                              : "Enable daily cleanup"}
                          </Button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
            {t === "Overview" && (
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="font-medium">Recent activity</h2>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => select("Activity Log")}
                  >
                    View all
                  </Button>
                </div>
                <History jobs={jobs.slice(0, 4)} />
              </div>
            )}
            {t === "Activity Log" && (
              <>
                <History jobs={log} />
                {log.length >= 100 && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => run("older", { offset: log.length })}
                  >
                    Load older activity
                  </Button>
                )}
              </>
            )}
            {t === "Settings" && (
              <>
                <div className="space-y-3">
                  <h2 className="text-base font-medium">
                    GitHub App ·{" "}
                    {configured ? "Credentials configured" : "Setup required"}
                  </h2>
                  <p className="break-words text-pretty text-muted-foreground">
                    Install a dedicated GitHub App with Actions read and write
                    access on selected repositories. Store CLEANUP_APP_ID,
                    CLEANUP_INSTALLATION_ID and CLEANUP_PRIVATE_KEY as Worker
                    secrets.
                  </p>
                  <a
                    className="mr-4 inline-block underline underline-offset-4"
                    href="https://github.com/settings/apps/new"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Register a GitHub App
                  </a>
                  <a
                    className="inline-block underline underline-offset-4"
                    href="https://github.com/settings/installations"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Manage GitHub installations
                  </a>
                </div>
                <div className="space-y-4">
                  <h2 className="font-medium">Defaults for new repositories</h2>
                  <PolicyForm
                    disabled={busy}
                    value={data.defaults}
                    save={(p) => run("defaults", p)}
                  />
                </div>
              </>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <Dialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent role="alertdialog">
          <DialogTitle>
            {confirm?.enable
              ? "Enable daily cleanup?"
              : "Delete eligible workflow runs?"}
          </DialogTitle>
          <DialogDescription className="mt-3">
            This permanently removes completed runs, logs and artifacts{" "}
            {confirm?.enable
              ? "every day at " + confirm.enable.hour + ":00 Eastern"
              : "after a fresh scan"}
            . Workflow files and releases stay in place.
          </DialogDescription>
          {targets.map((r) => (
            <p className="mt-3" key={r.id}>
              {r.name} · Older than {r.days} days
            </p>
          ))}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (confirm)
                  void (confirm.enable
                    ? run("policy", { ...confirm.enable, enabled: true })
                    : run("cleanup", { id: confirm.id }));
                setConfirm(undefined);
              }}
            >
              {confirm?.enable
                ? "Enable daily cleanup"
                : "Delete eligible runs"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
