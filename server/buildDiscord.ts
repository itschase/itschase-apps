const base = "https://discord.com/api/v10";
const snowflake = /^\d{15,22}$/;
type Channel = {
  id: string;
  name: string;
  type: number;
  parent_id?: string;
  guild_id?: string;
};
type RemoteHook = {
  id: string;
  token?: string;
  channel_id: string;
  guild_id: string;
  type: number;
  name: string;
  user?: { id: string };
};
export type Destination = {
  guildId: string;
  channelId: string;
  guild: string;
  channel: string;
  webhookId: string;
  managed: boolean;
};
export class BuildDiscord {
  constructor(private token: string) {}
  async request<T>(path: string, method = "GET", body?: object): Promise<T> {
    if (!this.token) throw new Error("Configure the itsChase Apps bot first.");
    const res = await fetch(base + path, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Bot " + this.token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok)
      throw new Error(
        res.status === 403
          ? "The bot needs View Channel and Manage Webhooks in this channel."
          : res.status === 429
            ? "Discord rate limited the bot. Try again shortly."
            : "Discord request failed (HTTP " + res.status + ").",
      );
    return (res.status === 204 ? null : await res.json()) as T;
  }
  async emojis(appId: string) {
    if (!snowflake.test(appId)) throw new Error("Invalid app ID");
    const result = await this.request<{
      items: {
        id: string;
        name: string;
        animated?: boolean;
        available?: boolean;
      }[];
    }>("/applications/" + appId + "/emojis");
    return result.items
      .filter(
        (e) =>
          e.available !== false &&
          snowflake.test(e.id) &&
          /^[a-zA-Z0-9_]{1,32}$/.test(e.name),
      )
      .map(
        (e) => "<" + (e.animated ? "a" : "") + ":" + e.name + ":" + e.id + ">",
      )
      .sort((a, b) => a.split(":")[1].localeCompare(b.split(":")[1]));
  }
  async channels(guild: string) {
    if (!snowflake.test(guild)) throw new Error("Select a Discord server.");
    const all = await this.request<Channel[]>("/guilds/" + guild + "/channels");
    const categories = new Map(
      all.filter((c) => c.type === 4).map((c) => [c.id, c.name]),
    );
    return all
      .filter(
        (c) =>
          [0, 5].includes(c.type) &&
          snowflake.test(c.id) &&
          (!c.guild_id || c.guild_id === guild),
      )
      .map((c) => ({
        id: c.id,
        name: c.name,
        category: categories.get(c.parent_id || "") || "",
      }))
      .sort(
        (a, b) =>
          a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
      );
  }
  async destination(guildId: string, channelId: string) {
    if (!snowflake.test(guildId) || !snowflake.test(channelId))
      throw new Error("Select a channel.");
    const [channels, guild] = await Promise.all([
      this.channels(guildId),
      this.request<{ name: string }>("/guilds/" + guildId),
    ]);
    const channel = channels.find((c) => c.id === channelId);
    if (!channel)
      throw new Error("Choose a text or announcement channel in this server.");
    return { guildId, channelId, guild: guild.name, channel: channel.name };
  }
  async provision(guildId: string, channelId: string) {
    const dest = await this.destination(guildId, channelId);
    const path = "/channels/" + channelId + "/webhooks";
    const [me, existing] = await Promise.all([
      this.request<{ id: string }>("/users/@me"),
      this.request<RemoteHook[]>(path),
    ]);
    const name = "itsChase Apps Builds";
    const found = existing.find(
      (h) => h.type === 1 && h.name === name && h.user?.id === me.id && h.token,
    );
    const hook =
      found || (await this.request<RemoteHook>(path, "POST", { name }));
    if (
      !snowflake.test(hook.id) ||
      !hook.token ||
      hook.channel_id !== channelId ||
      hook.guild_id !== guildId
    )
      throw new Error("Discord did not confirm the selected channel.");
    return {
      url: base + "/webhooks/" + hook.id + "/" + hook.token,
      info: { ...dest, webhookId: hook.id, managed: true },
    };
  }
  async inspect(url: string, managed: boolean) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok)
      throw new Error("Webhook verification failed (HTTP " + res.status + ").");
    const h = (await res.json()) as RemoteHook;
    if (
      !snowflake.test(h.guild_id) ||
      !snowflake.test(h.channel_id) ||
      !snowflake.test(h.id)
    )
      throw new Error("Invalid destination.");
    let dest = {
      guildId: h.guild_id,
      channelId: h.channel_id,
      guild: h.guild_id,
      channel: h.channel_id,
    };
    try {
      dest = await this.destination(h.guild_id, h.channel_id);
    } catch {
      /* Keep Discord-confirmed IDs for servers the bot cannot see. */
    }
    return { ...dest, webhookId: h.id, managed };
  }
}
