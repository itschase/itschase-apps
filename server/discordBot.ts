const DISCORD_API_BASE = "https://discord.com/api/v10";
const ADMINISTRATOR_BIT = 0x8n;

export interface DiscordBotGuild {
  id: string;
  name: string;
  iconUrl: string | null;
  owner: boolean;
  permissions: string;
  hasAdministrator: boolean;
  status: "ready" | "needs_setup";
}

export interface DiscordBotStatus {
  configured: boolean;
  botUser: { id: string; username: string } | null;
  guilds: DiscordBotGuild[];
  error?: string;
}

export function hasAdministratorPermission(permissionsStr: string | undefined): boolean {
  if (!permissionsStr || !/^\d+$/.test(permissionsStr)) return false;
  try {
    return (BigInt(permissionsStr) & ADMINISTRATOR_BIT) === ADMINISTRATOR_BIT;
  } catch {
    return false;
  }
}

export function mapDiscordGuilds(
  rawGuilds: Array<{ id: string; name: string; icon?: string | null; owner?: boolean; permissions?: string }>
): DiscordBotGuild[] {
  return rawGuilds
    .map((g) => {
      const permissions = typeof g.permissions === "string" ? g.permissions : "0";
      const hasAdmin = hasAdministratorPermission(permissions);
      const iconUrl =
        g.icon && /^[a-zA-Z0-9_]+$/.test(g.icon)
          ? `https://cdn.discordapp.com/icons/${encodeURIComponent(g.id)}/${encodeURIComponent(g.icon)}.png?size=64`
          : null;
      return {
        id: String(g.id),
        name: String(g.name),
        iconUrl,
        owner: Boolean(g.owner),
        permissions,
        hasAdministrator: hasAdmin,
        status: hasAdmin ? ("ready" as const) : ("needs_setup" as const)
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Reusable read-only Discord bot client.
 * Inspects bot identity and guild membership/Administrator bitfield without
 * creating invites, altering permissions, or sending messages.
 */
export class DiscordBotService {
  private readonly fetcher: typeof fetch;
  private readonly getToken: () => string | undefined;

  constructor(options?: { fetcher?: typeof fetch; getToken?: () => string | undefined }) {
    this.fetcher = options?.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.getToken = options?.getToken ?? (() => process.env["DISCORD_BOT_TOKEN"]?.trim());
  }

  private async request<T>(path: string, token: string): Promise<T> {
    const response = await this.fetcher(`${DISCORD_API_BASE}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bot ${token}`,
        "User-Agent": "itschase-apps-console (https://apps.itschase.workers.dev, 1.0)"
      },
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) {
      throw new Error(`Discord API returned HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  }

  async getStatus(): Promise<DiscordBotStatus> {
    const token = this.getToken();
    if (!token) {
      return {
        configured: false,
        botUser: null,
        guilds: [],
        error: "DISCORD_BOT_TOKEN is not configured."
      };
    }

    try {
      const [me, rawGuilds] = await Promise.all([
        this.request<{ id: string; username: string }>("/users/@me", token),
        this.request<Array<{ id: string; name: string; icon?: string | null; owner?: boolean; permissions?: string }>>(
          "/users/@me/guilds?limit=200",
          token
        )
      ]);

      return {
        configured: true,
        botUser: { id: String(me.id), username: String(me.username) },
        guilds: mapDiscordGuilds(Array.isArray(rawGuilds) ? rawGuilds : [])
      };
    } catch (err) {
      return {
        configured: true,
        botUser: null,
        guilds: [],
        error: err instanceof Error ? err.message : "Failed to query Discord API."
      };
    }
  }
}

export const discordBotService = new DiscordBotService();
