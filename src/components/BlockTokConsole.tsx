import * as React from "react";
import { CheckCircle2, Plus, RefreshCw, Trash2, AlertTriangle } from "lucide-react";
import { api, type BlockTokAdminStatusResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, Separator } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { toast } from "sonner";

const PAIR_REGEX = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7}):(0|[1-9]\d{0,7})$/;

export function BlockTokConsole() {
  const [status, setStatus] = React.useState<BlockTokAdminStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [draftPairs, setDraftPairs] = React.useState<string[]>([]);
  const [newPairInput, setNewPairInput] = React.useState("");
  const [pairError, setPairError] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [auditNote, setAuditNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getBlockTokStatus();
      setStatus(data);
      setDraftPairs(data.allowlist);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load BlockTok status.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const currentSet = React.useMemo(() => new Set(status?.allowlist ?? []), [status]);
  const draftSet = React.useMemo(() => new Set(draftPairs), [draftPairs]);
  const addedPairs = React.useMemo(
    () => draftPairs.filter((p) => !currentSet.has(p)),
    [draftPairs, currentSet]
  );
  const removedPairs = React.useMemo(
    () => (status?.allowlist ?? []).filter((p) => !draftSet.has(p)),
    [status, draftSet]
  );
  const hasAllowlistDiff = addedPairs.length > 0 || removedPairs.length > 0;

  const handleAddPair = (e: React.FormEvent) => {
    e.preventDefault();
    if (status?.policyReadOnly) return;
    setPairError(null);
    const pair = newPairInput.trim();
    if (!PAIR_REGEX.test(pair)) {
      setPairError("Use exact version:preview format (for example 1.2.75:0 or 1.2.75:2).");
      return;
    }
    if (draftPairs.includes(pair)) {
      setPairError("That version:preview pair is already in the list.");
      return;
    }
    if (draftPairs.length >= 32) {
      setPairError("Allowlist supports at most 32 entries.");
      return;
    }
    setDraftPairs((prev) => [...prev, pair].sort());
    setNewPairInput("");
  };

  const handleConfirmAllowlist = async () => {
    if (status?.policyReadOnly) return;
    setSaving(true);
    try {
      await api.updateBlockTokAllowlist(draftPairs, auditNote);
      setConfirmOpen(false);
      setAuditNote("");
      await load();
      toast.success("Isolated allowlist updated with audit entry");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allowlist update failed.");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="py-12 text-sm text-muted-foreground">Loading BlockTok diagnostics and policy...</div>
    );
  }

  if (!status) {
    return <div className="py-12 text-sm text-muted-foreground">Unable to load BlockTok status.</div>;
  }

  return (
    <div className="space-y-12 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">BlockTok</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Isolated policy workspace, verified release channels, request counts, and delivery status.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Refresh
        </Button>
      </div>

      {status.policyReadOnly && <p className="text-sm text-muted-foreground">Staging only. Live log collection settings and traffic are not connected.</p>}
      {/* Release channels */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Verified release channels</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-border bg-card p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Stable channel (preview 0)</span>
              <span className="font-mono tabular-nums">
                {status.latestVersions.stable ? status.latestVersions.stable.tag_name : "Unavailable"}
              </span>
            </div>
            {status.latestVersions.stable ? (
              <>
                <p className="font-mono text-xs text-neutral-300 truncate">
                  SHA-256: {status.latestVersions.stable.sha256}
                </p>
                <p className="text-xs text-muted-foreground">
                  Allowlisted:{" "}
                  <span className="text-foreground">
                    {status.allowlist.includes(
                      `${status.latestVersions.stable.tag_name.replace(/^v/, "")}:0`
                    )
                      ? "Eligible"
                      : "Disabled"}
                  </span>
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                GitHub release lookup returned no verified stable release.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-border bg-card p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Preview channel</span>
              <span className="font-mono tabular-nums">
                {status.latestVersions.preview ? status.latestVersions.preview.tag_name : "None offered"}
              </span>
            </div>
            {status.latestVersions.preview ? (
              <>
                <p className="font-mono text-xs text-neutral-300 truncate">
                  SHA-256: {status.latestVersions.preview.sha256}
                </p>
                <p className="text-xs text-muted-foreground">
                  Build number:{" "}
                  <span className="font-mono text-foreground tabular-nums">
                    {status.latestVersions.preview.preview_build}
                  </span>
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                No active prerelease candidate currently verified.
              </p>
            )}
          </div>
        </div>
      </section>

      <Separator />

      {/* Allowlist editor with before/after diff */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Automatic session logging allowlist (isolated)
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Exact <span className="font-mono">version:preview</span> pairs permitted for automatic session intake in this preview workspace. Production Worker secrets remain untouched.
            </p>
          </div>
          {hasAllowlistDiff && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDraftPairs(status.allowlist);
                  setPairError(null);
                }}
              >
                Reset
              </Button>
              <Button size="sm" onClick={() => setConfirmOpen(true)}>
                Review diff & apply
              </Button>
            </div>
          )}
        </div>

        <form onSubmit={handleAddPair} className="flex flex-col sm:flex-row gap-3 max-w-md">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="add-pair-input" className="sr-only">
              Add version:preview pair
            </Label>
            <Input
              id="add-pair-input"
              placeholder="1.2.75:0"
              className="font-mono text-xs"
              value={newPairInput}
              onChange={(e) => setNewPairInput(e.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" size="default">
            <Plus className="h-3.5 w-3.5" />
            Add pair
          </Button>
        </form>
        {pairError && <p className="text-xs text-red-400">{pairError}</p>}

        {draftPairs.length === 0 ? (
          <div className="rounded-md border border-border bg-card p-4 text-xs text-muted-foreground">
            Allowlist is empty — automatic session logging is disabled for all builds.
          </div>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {draftPairs.map((pair) => {
              const isNew = !currentSet.has(pair);
              return (
                <div key={pair} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-foreground tabular-nums">{pair}</span>
                    {isNew && <span className="text-emerald-400">Pending add</span>}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${pair}`}
                    onClick={() => setDraftPairs((prev) => prev.filter((p) => p !== pair))}
                    className="rounded p-1 text-muted-foreground hover:bg-neutral-800 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {removedPairs.length > 0 && (
          <p className="text-xs text-amber-400">
            Pending removal: <span className="font-mono">{removedPairs.join(", ")}</span>
          </p>
        )}
      </section>

      <Separator />

      {/* Privacy-preserving request counts & recent version checks */}
      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Request counts & recent version checks</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Counts requests only. No user identifiers, edge IPs, or diagnostic report bodies are stored here.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            ["Policy checks", status.requestCounts.policy],
            ["Preview checks", status.requestCounts.preview],
            ["v1 reports", status.requestCounts.reports],
            ["v1 sessions", status.requestCounts.session],
            ["v3 diagnostics", status.requestCounts.v3Diagnostics]
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-border bg-card p-3.5">
              <p className="text-[11px] text-muted-foreground">{label}</p>
              <p className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
                {value}
              </p>
            </div>
          ))}
        </div>

        {status.recentChecks.length === 0 ? (
          <p className="text-xs text-muted-foreground">No policy or preview checks recorded in this session yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Time</th>
                  <th className="px-4 py-2.5 font-medium">Route</th>
                  <th className="px-4 py-2.5 font-medium">Build</th>
                  <th className="px-4 py-2.5 font-medium">Eligibility</th>
                  <th className="px-4 py-2.5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {status.recentChecks.map((check) => (
                  <tr key={check.id}>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground tabular-nums">
                      {new Date(check.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-foreground">{check.route}</td>
                    <td className="px-4 py-2.5 font-mono text-neutral-300 tabular-nums">
                      {check.version !== undefined ? `${check.version}:${check.preview ?? 0}` : "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      {check.collectLogs === undefined
                        ? "—"
                        : check.collectLogs
                          ? "collectLogs: true"
                          : "collectLogs: false"}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{check.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Separator />

      {/* Diagnostic delivery & parity status */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Diagnostic delivery & parity status</h2>
        <div className="rounded-lg border border-border bg-card p-5 space-y-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              ["REPORTS KV binding", status.bindings.reportsKv],
              ["REPORT_LIMIT rate limiter", status.bindings.rateLimiter],
              ["BLOCKTOK_REPORT_PUBLISHER DO", status.bindings.durablePublisher],
              ["GITHUB_ISSUE_CREATE_TOKEN", status.bindings.githubTokenConfigured],
              ["REVIEW_KEY", status.bindings.reviewKeyConfigured],
              ["PRIVATE_TICKET_KEY", status.bindings.privateTicketKeyConfigured]
            ].map(([name, ok]) => (
              <div key={String(name)} className="flex items-center justify-between border-b border-border/60 pb-2">
                <span className="font-mono text-neutral-300">{name}</span>
                {ok ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Active
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Unset
                  </span>
                )}
              </div>
            ))}
          </div>
          <p className="text-muted-foreground">{status.parityNote}</p>
        </div>
      </section>

      {/* Audit log */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Allowlist audit log</h2>
        {status.auditLog.length === 0 ? (
          <p className="text-xs text-muted-foreground">No allowlist changes recorded in this session.</p>
        ) : (
          <div className="space-y-2">
            {status.auditLog.map((entry) => (
              <div key={entry.id} className="rounded-md border border-border bg-card p-4 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{entry.note}</span>
                  <span className="font-mono text-muted-foreground tabular-nums">
                    {new Date(entry.timestamp).toLocaleString()}
                  </span>
                </div>
                <p className="font-mono text-[11px] text-muted-foreground">
                  Actor: {entry.actorId}
                  {entry.added.length > 0 ? ` · + ${entry.added.join(", ")}` : ""}
                  {entry.removed.length > 0 ? ` · - ${entry.removed.join(", ")}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Before / After Diff Confirmation Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm allowlist change</DialogTitle>
            <DialogDescription>
              Review the exact before/after diff before updating the isolated policy allowlist.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4 text-xs">
            <div className="rounded-md border border-border bg-[#0d0d10] p-3 space-y-2 font-mono">
              <p className="text-muted-foreground">
                Before:{" "}
                <span className="text-neutral-300">
                  {status.allowlist.length ? status.allowlist.join(", ") : "(empty)"}
                </span>
              </p>
              <p className="text-muted-foreground">
                After:{" "}
                <span className="text-foreground">
                  {draftPairs.length ? draftPairs.join(", ") : "(empty)"}
                </span>
              </p>
              {addedPairs.length > 0 && (
                <p className="text-emerald-400">+ Added: {addedPairs.join(", ")}</p>
              )}
              {removedPairs.length > 0 && (
                <p className="text-amber-400">- Removed: {removedPairs.join(", ")}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="allowlist-audit-note">Audit note</Label>
              <Input
                id="allowlist-audit-note"
                placeholder="Reason for allowlist change..."
                value={auditNote}
                onChange={(e) => setAuditNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving || status.policyReadOnly} onClick={handleConfirmAllowlist}>
              {saving ? "Applying..." : "Confirm change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
