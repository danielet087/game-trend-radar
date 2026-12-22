import { JOBS, ACTION_REFRESH } from "./primitives.js";
export function createSchedulerState() {
return { disposed:false, busy:false, site:null, filesRead:0, pending:new Set(), alert:{ status:"loading", value:null, at:0 },
  queue:null, growth:null, content:null, twitch:null, igdb:null, descriptions:null, review:null, games:null, runs:[], repoChecks:{}, repoErrors:{} };
}
export function freshRepositories(state) {
return Object.fromEntries([...new Set(JOBS.map(j => j.repo))].map(repo => [repo, !state.repoErrors[repo] && Date.now() - (state.repoChecks[repo] || 0) <= ACTION_REFRESH + 30000]));
}
