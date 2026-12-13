import * as React from "react";
import { ArrowRight } from "lucide-react";

export function AdminHome({ onNavigate }: { onNavigate: (path: string) => void }) {
  const sections = [
    { title: "GitHub Management", description: "Manage repositories, schedule Actions cleanup and review activity.", path: "/admin/github" },
    {
      title: "Pages",
      description: "Compose layouts, manage drafts, preview desktop and mobile, and publish revisions.",
      path: "/admin/pages"
    },
    {
      title: "BlockTok",
      description: "Inspect verified release versions, policy eligibility, request counts, and delivery status.",
      path: "/admin/blocktok"
    },
    {
      title:"Cloudflare Build Notifiers",
      description:"Route build events to Discord, customize messages and review delivery history.",
      path:"/admin/cloudflare-build-notifiers"
    },
    {
      title: "Discord",
      description: "Inspect servers the bot belongs to and verify Administrator permissions.",
      path: "/admin/discord"
    }
  ];

  return (
    <div className="max-w-2xl space-y-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Console</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Private administration for apps.itschase.workers.dev.
        </p>
      </div>

      <div className="divide-y divide-border border-y border-border">
        {sections.map((item) => (
          <button
            key={item.path}
            type="button"
            onClick={() => onNavigate(item.path)}
            className="group flex w-full items-center justify-between gap-6 py-6 text-left transition-colors hover:bg-neutral-900/40 px-2 -mx-2 rounded-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div>
              <h2 className="text-base font-medium text-foreground">{item.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{item.description}</p>
            </div>
            <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
}
