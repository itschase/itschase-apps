import { useEffect, useState } from "react";
import { apiJson } from "@/lib/api";
import {
  colors,
  defaultEmoji,
  discordEmoji,
  events,
  validStyle,
  type EventName,
  type StatusStyles,
} from "@shared/notifiers";

export function EmojiText({ text = "" }: { text?: string }) {
  return (
    <>
      {text.split(/(<a?:[a-zA-Z0-9_]{1,32}:\d{15,22}>)/g).map((part, i) => {
        const m = discordEmoji.exec(part);
        if (!m) return part;
        return (
          <img
            key={i}
            className="nb-emoji"
            loading="lazy"
            alt={":" + m[2] + ":"}
            title={":" + m[2] + ":"}
            src={
              "https://cdn.discordapp.com/emojis/" +
              m[3] +
              ".webp?size=48" +
              (m[1] ? "&animated=true" : "")
            }
          />
        );
      })}
    </>
  );
}

export function BuildStatusVariables({
  styles,
  change,
}: {
  styles: StatusStyles;
  change: (v: StatusStyles) => void;
}) {
  const [emojis, setEmojis] = useState<string[]>([]),
    [status, note] = useState("Loading bot emojis…"),
    [open, choose] = useState<EventName>(),
    [filter, search] = useState(""),
    [refresh, reload] = useState(0);
  useEffect(() => {
    let active = true;
    note("Loading bot emojis…");
    apiJson<{ emojis: string[] }>("/api/admin/build-notifiers", {
      method: "POST",
      body: JSON.stringify({ action: "emojis" }),
    })
      .then((r) => {
        if (active) {
          setEmojis(r.emojis);
          note(
            r.emojis.length
              ? ""
              : "No application emojis yet. Upload emojis to itsChase Apps in Discord, then refresh.",
          );
        }
      })
      .catch((e) => {
        if (active) note(e.message);
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  const options = emojis.filter((s) =>
    s.split(":")[1].toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <section className="nb-stack">
      <div className="nb-row justify-between">
        <h3>Build status variables</h3>
        <button onClick={() => reload(refresh + 1)}>Refresh bot emojis</button>
      </div>
      <p>
        Shared across all projects. Edit <code>{"{{build.status_emoji}}"}</code>
        , <code>{"{{build.status}}"}</code> and <code>{"{{build.color}}"}</code>{" "}
        for each event. Leave a field blank to use its default.
      </p>
      <p role="status">{status || emojis.length + " bot emojis available"}</p>
      {events.map((k, i) => {
        const style = styles[k] || {};
        const patch = (fields: typeof style) =>
          change({ ...styles, [k]: { ...style, ...fields } });
        const color = style.color || colors[i],
          emoji = style.emoji || defaultEmoji[k];
        return (
          <div key={k} className="nb-box nb-stack">
            <div className="nb-row justify-between">
              <strong className="capitalize">{k}</strong>
              <button
                disabled={!Object.values(style).some(Boolean)}
                onClick={() => {
                  const next = { ...styles };
                  delete next[k];
                  change(next);
                  choose(undefined);
                }}
              >
                Reset
              </button>
            </div>
            <div className="nb-status-fields">
              <label>
                Emoji
                <input
                  aria-label={k + " emoji"}
                  placeholder={defaultEmoji[k]}
                  value={style.emoji || ""}
                  maxLength={64}
                  onChange={(e) => patch({ emoji: e.target.value.trim() })}
                />
              </label>
              <button
                aria-expanded={open === k}
                onClick={() => {
                  choose(open === k ? undefined : k);
                  search("");
                }}
              >
                Bot emojis
              </button>
              <label>
                Status label
                <input
                  aria-label={k + " status label"}
                  maxLength={64}
                  placeholder={k}
                  value={style.label || ""}
                  onChange={(e) => patch({ label: e.target.value })}
                />
              </label>
              <label>
                Color
                <input
                  aria-label={k + " color"}
                  type="color"
                  value={color}
                  onChange={(e) => patch({ color: e.target.value })}
                />
              </label>
            </div>
            {!validStyle(style) && (
              <p role="alert">
                Use a standard emoji or Discord markup like{" "}
                {"<:name:123456789012345678>"} or{" "}
                {"<a:name:123456789012345678>"}.
              </p>
            )}
            {open === k && (
              <div className="nb-stack">
                <label>
                  Find a bot emoji
                  <input
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
                <div className="nb-emoji-list">
                  {options.map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        patch({ emoji: s });
                        choose(undefined);
                      }}
                    >
                      <EmojiText text={s} />
                      {s.split(":")[1]}
                    </button>
                  ))}
                </div>
                {!options.length && <p>{status || "No matching emojis."}</p>}
              </div>
            )}
            <div className="nb-status-example" style={{ borderColor: color }}>
              <EmojiText text={emoji} /> Apps · Build {style.label?.trim() || k}
            </div>
          </div>
        );
      })}
    </section>
  );
}
