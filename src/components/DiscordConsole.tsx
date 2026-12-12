import * as React from "react";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { api, type DiscordBotStatusResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";

export function DiscordConsole() {
  const [status, setStatus] = React.useState<DiscordBotStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getDiscordGuilds();
      setStatus(data);
    } catch (err) {
      setStatus({
        configured: false,
        botUser: null,
        guilds: [],
        error: err instanceof Error ? err.message : "Failed to load Discord bot status."
      });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Discord</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Read-only guild membership and Administrator permission status for the configured bot.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Refresh
        </Button>
      </div>

      {loading && !status ? (
        <div className="border-t border-border py-12 text-sm text-muted-foreground">
          Querying Discord bot guilds...
        </div>
      ) : !status?.configured ? (
        <div className="rounded-lg border border-border bg-card p-6 space-y-2">
          <h2 className="text-sm font-medium text-foreground">Bot token not configured</h2>
          <p className="text-sm text-muted-foreground">
            Set <span className="font-mono text-foreground">DISCORD_BOT_TOKEN</span> in server secrets to inspect connected servers. No invites, permission edits, or messages are issued automatically.
          </p>
        </div>
      ) : status.error ? (
        <div className="rounded-lg border border-border bg-card p-6 space-y-2">
          <h2 className="text-sm font-medium text-foreground">Unable to query Discord</h2>
          <p className="text-sm text-muted-foreground">{status.error}</p>
        </div>
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center gap-6 border-y border-border py-4 text-xs text-muted-foreground">
            <div>
              Bot identity:{" "}
              <span className="font-mono text-foreground">
                {status.botUser ? `${status.botUser.username} (${status.botUser.id})` : "Unknown"}
              </span>
            </div>
            <div>
              Servers joined:{" "}
              <span className="font-mono text-foreground tabular-nums">{status.guilds.length}</span>
            </div>
          </div>

          {status.guilds.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-8 text-center">
              <p className="text-sm text-foreground">Bot is not currently in any servers</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Invite the bot manually from your Discord Developer Portal when ready.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Server</th>
                    <th className="px-4 py-3 font-medium">Guild ID</th>
                    <th className="px-4 py-3 font-medium">Administrator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {status.guilds.map((guild) => (
                    <tr key={guild.id} className="hover:bg-neutral-900/40">
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          {guild.iconUrl ? (
                            <img
                              src={guild.iconUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-7 w-7 rounded-full border border-border object-cover"
                            />
                          ) : (
                            <div className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-neutral-900 text-xs font-medium text-neutral-400">
                              {guild.name.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <span className="font-medium text-foreground">{guild.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-muted-foreground tabular-nums">
                        {guild.id}
                      </td>
                      <td className="px-4 py-3.5">
                        {guild.hasAdministrator ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Administrator granted
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Needs setup
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
