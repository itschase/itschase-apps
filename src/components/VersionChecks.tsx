import * as React from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import type { SamplePage } from "@shared/blockTokConfig";

const dateTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function VersionChecks({ canEnable, onEnable }: {
  canEnable: (pair: string) => boolean;
  onEnable: (pair: string) => void;
}) {
  const [cursors, setCursors] = React.useState<number[]>([]);
  const [page, setPage] = React.useState<SamplePage | null>(null);
  const [error, setError] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [attempt, retry] = React.useReducer(n => n + 1, 0);
  const before = cursors.at(-1);
  React.useEffect(() => {
    let current = true;
    setError(false);
    setLoading(true);
    setPage(null);
    api.getBlockTokChecks(before).then(result => {
      if (current) setPage(result);
    }, () => {
      if (current) setError(true);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [before, attempt]);

  return <section aria-labelledby="version-checks" aria-busy={loading} className="space-y-4">
    <div>
      <h2 id="version-checks" className="text-sm font-semibold">Recent version checks</h2>
      <p className="mt-1 text-xs text-muted-foreground">One sample per minute. Checks are automatically deleted after 24 hours. No account, device, IP, or report details are stored.</p>
    </div>
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading checks…</p>}
    {error && <div className="flex items-center gap-3" role="alert"><p className="text-sm">Couldn’t load version checks.</p><Button size="sm" variant="outline" onClick={retry}>Retry</Button></div>}
    {page && (page.entries.length ? <ul className="divide-y divide-border rounded-lg border border-border">
      {page.entries.map(entry => <li key={entry.minute} className="flex flex-wrap justify-between gap-3 px-4 py-2.5 text-xs">
        <time className="text-muted-foreground" dateTime={new Date(entry.observedAt).toISOString()}>{dateTime.format(entry.observedAt)}</time>
        <div className="flex items-center gap-3">
          <span className="font-mono">{entry.pair}</span>
          {canEnable(entry.pair) && <Button size="sm" variant="outline" onClick={() => onEnable(entry.pair)}
            aria-label={"Review enabling automatic uploads for " + entry.pair}>Review enable</Button>}
        </div>
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">{cursors.length ? "No older checks remain." : "No sampled checks in the last 24 hours."}</p>)}
    {(cursors.length > 0 || page?.nextBefore != null) && <nav aria-label="Version check pages" className="flex flex-wrap items-center justify-between gap-3">
      <Button size="sm" variant="outline" disabled={loading || cursors.length === 0} onClick={() => setCursors(old => old.slice(0, -1))}>Newer</Button>
      <span aria-live="polite" className="text-xs text-muted-foreground">Page {cursors.length + 1}</span>
      <Button size="sm" variant="outline" disabled={loading || page?.nextBefore == null} onClick={() => {
        if (page?.nextBefore != null) setCursors(old => [...old, page.nextBefore!]);
      }}>Older</Button>
    </nav>}
  </section>;
}
