import * as React from "react";
import { ArrowUpRight, CheckCircle2, Plus, RefreshCw, Trash2, AlertTriangle } from "lucide-react";
import { api, type BlockTokAdminStatusResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RELEASE_TAG, type Channels } from "../shared/config";
import { toast } from "sonner";
import { VersionChecks } from "./VersionChecks";
import { CatalogManifest } from "./CatalogManifest";
import { CatalogInbox } from "./CatalogInbox";
import { DiagnosticWindows } from "./DiagnosticWindows";
import { CatalogProcessing } from "./CatalogProcessing";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const sections = [
  ["overview", "Overview"], ["receivers", "Receivers"], ["manifest", "Manifest"], ["version-checks", "Version checks"],
  ["history", "Config history"], ["configuration", "Configuration"]
] as const;

function activeSection() {
  const tab = new URLSearchParams(window.location.search).get("tab");
  return sections.some(([key]) => key === tab) ? tab! : "overview";
}

const PAIR_REGEX = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7}):(0|[1-9]\d{0,7})$/;

export function BlockTokConsole() {
  const [tab, setTab] = React.useState(activeSection);
  const changeTab = (next: string) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("tab"); else url.searchParams.set("tab", next);
    window.history.replaceState(window.history.state, "", url);
  };
  const [status, setStatus] = React.useState<BlockTokAdminStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [checksRevision, setChecksRevision] = React.useState(0);
  const [draftChannels, setDraftChannels] = React.useState<Channels>({ stable: "latest", preview: "latest" });
  const [draftDenied, setDraftDenied] = React.useState<string[]>([]);
  const [draftPairs, setDraftPairs] = React.useState<string[]>([]);
  const [buildSearch, setBuildSearch] = React.useState("");
  const [buildFilter, setBuildFilter] = React.useState("all");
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
      setDraftDenied(data.denied ?? []);
      if (data.channels) setDraftChannels(data.channels);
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
  const hasChannelDiff = !!status?.channels && (draftChannels.stable !== status.channels.stable || draftChannels.preview !== status.channels.preview);
  const invalidTag = (["stable", "preview"] as const).some(name =>
    !["latest", "off"].includes(draftChannels[name]) && !RELEASE_TAG[name].test(draftChannels[name]));
  const deniedSet = new Set(status?.denied ?? []);
  const draftDeniedSet = new Set(draftDenied);
  const changedDenials = [...new Set([...deniedSet, ...draftDeniedSet])].filter(pair => deniedSet.has(pair) !== draftDeniedSet.has(pair));
  const hasAllowlistDiff = addedPairs.length > 0 || removedPairs.length > 0 || changedDenials.length > 0;

  const activeStable = status?.latestVersions.stable?.tag_name.slice(1);
  const activePreview = status?.latestVersions.preview?.tag_name.replace(/^v/, "").replace("-preview.", ":");
  const latestPair = activeStable ? activeStable + ":0" : null;
  const isOn = (pair: string, draft: boolean) => {
    const denied = draft ? draftDeniedSet : deniedSet;
    const allowed = draft ? draftSet : currentSet;
    return !denied.has(pair) && (allowed.has(pair) || pair === latestPair);
  };
  const catalog = new Set(status?.releasedBuilds ?? []);
  const visibleBuilds = [...new Set([
    ...(activeStable ? [activeStable + ":0"] : []), ...(activePreview ? [activePreview] : []),
    ...(status?.releasedBuilds ?? []), ...(status?.allowlist ?? []), ...draftPairs, ...draftDenied, ...(status?.denied ?? []),
    ...(status?.auditLog.flatMap(entry => [...entry.before, ...entry.after, ...(entry.beforeDenied ?? []), ...(entry.afterDenied ?? [])]) ?? [])
  ])].filter(pair => PAIR_REGEX.test(pair)).sort((a,b) => {
    const latest = activeStable + ":0";
    if (a === latest || b === latest) return a === latest ? -1 : 1;
    const av = a.split(/[.:]/).map(Number), bv = b.split(/[.:]/).map(Number);
    for (let i=0;i<4;i++) if (av[i] !== bv[i]) return i === 3 && (!av[i] || !bv[i])
      ? av[i] - bv[i] : bv[i] - av[i];
    return 0;
  }).filter(pair => {
    const isStable = pair.endsWith(":0");
    const version = pair.split(":")[0];
    const label = isStable ? version+" stable" : version+" preview "+pair.split(":")[1];
    return (buildFilter === "all" || (buildFilter === "enabled" && isOn(pair,true)) ||
      (buildFilter === "stable" && isStable) || (buildFilter === "preview" && !isStable)) &&
      (pair.includes(buildSearch.trim()) || label.includes(buildSearch.trim().toLowerCase()));
  });

  const stageUploadPair = (pair: string) => {
    if (status?.policyReadOnly || saving) return;
    setPairError(null);
    if (!PAIR_REGEX.test(pair)) {
      setPairError("Use exact version:preview format (for example 1.2.75:0 or 1.2.75:2).");
      return;
    }
    if (isOn(pair, true)) {
      setPairError("That version:preview pair is already in the list.");
      return;
    }
    if (pair !== latestPair && !draftSet.has(pair) && draftPairs.length >= 32) {
      setPairError("Allowlist supports at most 32 entries.");
      return;
    }
    if (pair !== latestPair) setDraftPairs(prev => [...new Set([...prev, pair])].sort());
    setDraftDenied(prev => prev.filter(value => value !== pair));
    setNewPairInput("");
    return true;
  };
  const handleAddPair = (e: React.FormEvent) => {
    e.preventDefault();
    stageUploadPair(newPairInput.trim());
  };

  const handleConfirmAllowlist = async () => {
    if (status?.policyReadOnly) return;
    setSaving(true);
    try {
      if (status?.managed) {
        await api.updateBlockTokConfig({
          expectedRevision: status.revision!, pairs: draftPairs, denied: draftDenied, channels: draftChannels, note: auditNote
        });
      } else await api.updateBlockTokAllowlist(draftPairs, auditNote);
      setConfirmOpen(false);
      setAuditNote("");
      await load();
      toast.success("BlockTok settings saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allowlist update failed.");
    } finally {
      setSaving(false);
    }
  };

  const dirty = hasAllowlistDiff || hasChannelDiff;

  if (loading && !status) {
    return (
      <div className="py-12 text-sm text-muted-foreground">Loading BlockTok diagnostics and policy...</div>
    );
  }

  if (!status) {
    return <div className="flex items-center gap-3 py-12 text-sm text-muted-foreground" role="alert">
      <span>Unable to load BlockTok status.</span>
      <Button variant="outline" size="sm" onClick={load}>Retry</Button>
    </div>;
  }

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">BlockTok</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Manage diagnostic upload eligibility, update channels, and receiver status.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => { void load(); setChecksRevision(n => n + 1); }} disabled={loading || dirty || saving} title={dirty ? "Save or discard edits before refreshing" : undefined}>
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Refresh
        </Button>
      </div>

      {status.policyReadOnly && <p className="text-sm text-muted-foreground">Read-only. Live settings cannot be changed here.</p>}
      {dirty && <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 shadow-sm">
        <p className="text-sm font-medium" role="status">Unsaved BlockTok settings</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={saving} onClick={() => {
            setDraftPairs(status.allowlist); setDraftDenied(status.denied ?? []);
            if (status.channels) setDraftChannels(status.channels);
            setPairError(null);
          }}>Discard edits</Button>
          <Button size="sm" disabled={invalidTag || saving || status.policyReadOnly} onClick={() => setConfirmOpen(true)}>
            Review and save
          </Button>
        </div>
        {invalidTag && <p className="basis-full text-xs text-amber-300">Fix the preview release tag in Configuration before saving.</p>}
      </div>}
      <Tabs value={tab} onValueChange={changeTab} activationMode="manual" className="space-y-5">
        <div className="overflow-x-auto pb-1">
          <TabsList aria-label="BlockTok management">
            {sections.map(([key, label]) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="overview" className="space-y-7">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <OverviewStatus title="Stable channel" value={status.latestVersions.stable?.tag_name ?? "Unavailable"}
              detail="Follows the latest verified GitHub release." />
            <OverviewStatus title="Diagnostics publishing"
              value={status.bindings.durablePublisher && status.bindings.githubTokenConfigured ? "Configured" : "Not fully configured"}
              detail="For opted-in diagnostics only. See Receivers for configuration details." />
            <OverviewStatus title="Creator username intake" value={status.catalogIntake?.acceptingUploads ? "Private test active" : status.catalogIntake ? "Not accepting" : "Status unavailable"}
              detail="Separate from diagnostics. See Receivers for the Apps endpoint and staging status." />
          </div>
          {/* Automatic diagnostics editor with before/after diff */}
      <section aria-labelledby="automatic-diag" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="automatic-diag" className="text-base font-semibold text-foreground">
              Automatic diagnostic uploads
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              The latest stable build is on by default. Newer test builds appear automatically after a version check if their iOS build passed in the BlockTok repository. Switch off a build to stop automatic uploads. Users still have to opt in; manual reports are unaffected.
            </p>
          </div>

        </div>

          {status.managed && !status.policyReadOnly && (
            <form onSubmit={handleAddPair} className="space-y-2">
              <Label htmlFor="add-unreleased-build">Add an unreleased test build</Label>
              <div className="flex max-w-md flex-col gap-2 sm:flex-row">
                <Input id="add-unreleased-build" placeholder="1.3.1:0" value={newPairInput}
                  onChange={event => { setNewPairInput(event.target.value); setPairError(null); }}
                  aria-describedby="unreleased-build-help" autoComplete="off" spellCheck={false} />
                <Button type="submit" variant="secondary" disabled={saving || !newPairInput.trim()}>Add build</Button>
              </div>
              <p id="unreleased-build-help" className="text-xs text-muted-foreground">
                Enter the exact version and preview number. Use :0 for a stable-mode test build. Uploads start only after review and save, and only for users who opt in.
              </p>
              {pairError && <p role="alert" className="text-xs text-red-400">{pairError}</p>}
            </form>
          )}
          {status.managed ? <>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <Label htmlFor="release-search" className="sr-only">Search builds</Label>
              <Input id="release-search" placeholder="Search versions" value={buildSearch} onChange={e => setBuildSearch(e.target.value)} />
            </div>
            <Select value={buildFilter} onValueChange={setBuildFilter}>
              <SelectTrigger aria-label="Filter builds" className="sm:w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All builds</SelectItem>
                <SelectItem value="stable">Stable</SelectItem>
                <SelectItem value="preview">Preview</SelectItem>
                <SelectItem value="enabled">Uploads on</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {status.releasedBuilds === null && <p role="status" className="text-xs text-muted-foreground">GitHub’s release list is temporarily unavailable. Known builds still work.</p>}
          {visibleBuilds.length === 0 ? <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">No builds match.</p> :
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {visibleBuilds.map(pair => {
                const [version, preview] = pair.split(":");
                const latest = pair === activeStable + ":0";
                const checked = isOn(pair,true);
                const dirty = checked !== isOn(pair,false) || draftDeniedSet.has(pair) !== deniedSet.has(pair);
                const limit = !checked && !latest && draftPairs.length >= 32;
                const channel = preview === "0" ? "Stable" : "Preview " + preview;
                return <li key={pair} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="flex items-center gap-2">
                      <span className="font-mono text-sm">{version}</span>
                      {latest && <span className="rounded bg-accent px-2 py-0.5 text-[11px]">Latest stable</span>}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">{channel}{!catalog.has(pair) && !latest ? " · Known build" : ""}{dirty ? " · Unsaved" : ""}</p>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-muted-foreground">{limit ? "Limit reached" : latest && checked && !draftSet.has(pair) ? "On by default" : checked ? "On" : "Off"}</span>
                    <Switch aria-label={"Automatic uploads for " + version + " " + channel} checked={checked}
                      disabled={saving || status.policyReadOnly || limit} onCheckedChange={next => {
                        if (!next && draftDenied.length >= 128 && !draftDeniedSet.has(pair)) {
                          toast.error("This policy already has 128 explicit off overrides.");
                          return;
                        }
                        setDraftPairs(prev => next && !latest ? [...new Set([...prev,pair])].sort() : prev.filter(p => p !== pair));
                        setDraftDenied(prev => next ? prev.filter(p => p !== pair)
                          : [...new Set([...prev,pair])].sort());
                      }} />
                  </div>
                </li>;
              })}
            </ul>}
        </> : <>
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
                    disabled={status.policyReadOnly || saving}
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

        </>}
        {removedPairs.length > 0 && (
          <p className="text-xs text-amber-400">
            Pending removal: <span className="font-mono">{removedPairs.join(", ")}</span>
          </p>
        )}
      </section>
        </TabsContent>
        <TabsContent value="receivers" className="space-y-7">
          <section aria-labelledby="blocktok-catalog-receiver" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="blocktok-catalog-receiver" className="text-sm font-semibold">Creator username intake</h2>
              <span className="rounded-full border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground">
                {status.catalogIntake?.state === "staging_only" ? "Local staging only" : status.catalogIntake?.state === "public_release" ? "Live (1.3.5)" : status.catalogIntake?.state === "owner_pilot" ? "Private test active" : status.catalogIntake?.state === "disabled" ? "Off" : "Status unavailable"}
              </span>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-card p-4">
              <p className="text-sm text-muted-foreground">This receiver is separate from diagnostic reports. It is intended for verified Shop and Series records sent by BlockTok directly to Apps.</p>
              {status.catalogIntake && <p className="break-all font-mono text-xs">{status.catalogIntake.method} {status.catalogIntake.path}</p>}
              <p className="text-xs text-muted-foreground">{status.catalogIntake?.state === "staging_only" ? "Live username uploads are not enabled. Local staging uses test data only." : status.catalogIntake?.state === "public_release" ? "BlockTok 1.3.5 sends qualifying creator records to the private inbox. Daily processing deduplicates them; the catalog does not trigger blocks." : status.catalogIntake?.state === "owner_pilot" ? "Only the authorized 1.3.5 test build on the approved network can send qualifying creator records. No TikTok API or catalog setting is required." : status.catalogIntake?.state === "disabled" ? "The private intake window is closed." : "This Apps build did not report the catalog receiver state."}</p>
              <a className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4 focus-visible:ring-2"
                href="https://github.com/itschase/BlockTok/blob/main/docs/blocktok-storing-known-accounts.md"
                target="_blank" rel="noopener noreferrer">Catalog intake spec <ArrowUpRight aria-hidden="true" className="size-3" /></a>
            </div>
          </section>
          <CatalogProcessing />
          <CatalogInbox />
          <DiagnosticWindows />
          {/* Diagnostic delivery & parity status */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Diagnostics receiver status</h2>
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
          {!status.managed && <p className="text-muted-foreground">{status.parityNote}</p>}
        </div>
      </section>
        </TabsContent>
        <TabsContent value="manifest" className="space-y-7"><CatalogManifest /></TabsContent>
        <TabsContent value="version-checks" className="space-y-7">
          {status.managed && <VersionChecks key={checksRevision}
          canEnable={pair => !status.policyReadOnly && !saving && !invalidTag && PAIR_REGEX.test(pair) && !isOn(pair, true)}
          onEnable={pair => { if (stageUploadPair(pair)) setConfirmOpen(true); }} />}

      {/* Local-only request counts */}
      {!status.managed && <section className="space-y-4">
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
      </section>}
        </TabsContent>
        <TabsContent value="history" className="space-y-7">
          {/* Audit log */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Configuration history</h2>
        {status.auditLog.length === 0 ? (
          <p className="text-xs text-muted-foreground">No settings changes recorded.</p>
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
                {entry.afterDenied && [...new Set([...(entry.beforeDenied ?? []), ...entry.afterDenied])].filter(pair =>
                  (entry.beforeDenied ?? []).includes(pair) !== entry.afterDenied!.includes(pair)).map(pair =>
                  <p key={pair} className="font-mono">{pair}: {entry.afterDenied!.includes(pair) ? "Off override set" : "Off override removed"}</p>)}
                {entry.beforeChannels && entry.afterChannels && (["stable", "preview"] as const).map(name =>
                  entry.beforeChannels![name] !== entry.afterChannels![name] && <p key={name} className="font-mono">
                    {name}: {entry.beforeChannels![name]} → {entry.afterChannels![name]}
                  </p>)}
              </div>
            ))}
          </div>
        )}
      </section>
        </TabsContent>
        <TabsContent value="configuration" className="space-y-7">
          {status.managed && <section className="space-y-4" aria-labelledby="blocktok-links">
        <h2 id="blocktok-links" className="text-sm font-semibold">Configuration links</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {([
            ["Version check", "/api/blocktok/v1/policy?version=" + (status.latestVersions.stable?.tag_name.slice(1) ?? status.allowlist.find(pair => pair.endsWith(":0"))?.split(":")[0] ?? "0.0.0") + "&preview=0"],
            ["Preview update feed", "/api/blocktok/v1/update/preview"],
            ["Diagnostics readiness", "/api/blocktok/v3/diagnostics"],
            ["GitHub release list", "https://github.com/itschase/BlockTok/releases"]
          ] as const).map(([label, path]) => <a key={label} href={path} target="_blank" rel="noreferrer"
            className="block rounded-lg border border-border bg-card px-4 py-3 focus-visible:ring-2 hover:bg-accent">
            <span className="block text-sm font-medium">{label} <span aria-hidden="true">↗</span></span>
            <span className="block break-all font-mono text-xs text-muted-foreground">{path}</span>
          </a>)}
        </div>
      </section>}
      {/* Release channels */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">Verified release channels</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-border bg-card p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Stable channel (preview 0)</span>
              <span className="font-mono tabular-nums">
                {status.latestVersions.stable ? status.latestVersions.stable.tag_name : status.channels?.stable === "off" ? "Paused" : "Unavailable"}
              </span>
            </div>
            {status.latestVersions.stable ? (
              <>
                <p className="font-mono text-xs text-neutral-300 truncate">
                  SHA-256: {status.latestVersions.stable.sha256}
                </p>
                <p className="text-xs text-muted-foreground">
                  Automatic uploads:{" "}
                  <span className="text-foreground">
                    {isOn(
                      `${status.latestVersions.stable.tag_name.replace(/^v/, "")}:0`, false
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
                {status.latestVersions.preview ? status.latestVersions.preview.tag_name : status.channels?.preview === "off" ? "Paused" : "None verified"}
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

      {status.managed && <section className="space-y-4" aria-labelledby="offer-settings">
        <div>
          <h2 className="text-sm font-semibold" id="offer-settings">App update settings</h2>
          <p className="text-xs text-muted-foreground">Stable always uses GitHub’s latest verified stable release. You can manage preview offers separately.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <p className="text-xs font-medium">Stable offer</p>
            <p className="text-sm">Follow GitHub <span className="ml-2 text-xs text-muted-foreground">Automatic</span></p>
          </div>
          {(["preview"] as const).map(name => {
            const setting = draftChannels[name];
            const mode = setting === "latest" || setting === "off" ? setting : "pin";
            const bad = mode === "pin" && !RELEASE_TAG[name].test(setting);
            const field = "blocktok-" + name;
            return <div key={name} className="space-y-3 rounded-lg border border-border bg-card p-4">
              <Label id={field + "-label"} htmlFor={field} className="capitalize">{name} offer</Label>
              <Select value={mode} disabled={saving || status.policyReadOnly} onValueChange={value => setDraftChannels(prev => ({
                ...prev, [name]: value === "pin" ? (status.latestVersions[name]?.tag_name ?? "") : value
              }))}>
                <SelectTrigger id={field} aria-labelledby={field + "-label"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="latest">Follow GitHub</SelectItem>
                  <SelectItem value="pin">Pin a release</SelectItem>
                  <SelectItem value="off">Pause updates</SelectItem>
                </SelectContent>
              </Select>
              {mode === "pin" && <div className="space-y-2">
                <Label htmlFor={field + "-tag"}>GitHub release tag</Label>
                <Input id={field + "-tag"} disabled={saving || status.policyReadOnly} maxLength={50} className="font-mono" aria-invalid={bad}
                  aria-describedby={field + "-hint"} value={setting} onChange={e => {
                    const value = e.target.value.trim();
                    setDraftChannels(prev => ({ ...prev, [name]: value }));
                  }} />
                <p id={field + "-hint"} className={bad ? "text-xs text-red-300" : "text-xs text-muted-foreground"}>
                  Format: v2.0.0-preview.1
                </p>
              </div>}
            </div>;
          })}
        </div>
      </section>}
        </TabsContent>
      </Tabs>

      {/* Before / After Diff Confirmation Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm BlockTok settings</DialogTitle>
            <DialogDescription>
              Review the changes before applying them to version checks and automatic uploads.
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
              {status.channels && (["stable", "preview"] as const).map(name =>
                status.channels![name] !== draftChannels[name] && <p key={name} className="break-all">
                  {name}: {status.channels![name]} → {draftChannels[name]}
                </p>)}
              {changedDenials.map(pair => <p key={pair}>
                {pair}: {draftDeniedSet.has(pair) ? "automatic uploads explicitly off" : "off override removed"}
              </p>)}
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
                placeholder="Reason for the change (optional)"
                maxLength={300}
                value={auditNote}
                onChange={(e) => setAuditNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button disabled={saving || status.policyReadOnly || invalidTag} onClick={handleConfirmAllowlist}>
              {saving ? "Applying..." : "Confirm change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}


function OverviewStatus({ title, value, detail }: { title: string; value: string; detail: string }) {
  return <div className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4">
    <p className="text-xs font-medium text-muted-foreground">{title}</p>
    <p className="break-words text-base font-semibold">{value}</p>
    <p className="text-xs leading-relaxed text-muted-foreground">{detail}</p>
  </div>;
}
