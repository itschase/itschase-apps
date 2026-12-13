export type Repository = { id: number; name: string };
export type Policy = { days: number; hour: number; enabled: boolean };
export type Managed = Repository & Policy & { next: number; checked: boolean };
export type Job = {
  id: string;
  repo: number;
  name: string;
  type: "check" | "cleanup" | "scheduled";
  started: number;
  ended: number;
  cutoff: number;
  page: number;
  status:
    "Scanning" | "Deleting" | "Completed" | "Partial" | "Stopped" | "Failed";
  scanned: number;
  eligible: number;
  deleted: number;
  skipped: number;
  failed: number;
  errors: string[];
  retry: number;
};
export type Dashboard = {
  webhook: {version:string;received:number;event:string}|null;
  configured: boolean;
  repos: Managed[];
  jobs: Job[];
  defaults: Policy;
  total: number;
  daily: { day: string; count: number }[];
};
