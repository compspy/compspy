// What the app knows about the signed-in person, shared by every screen.
import { loadAll } from './api.js';

export const state = {
  session: null,
  user: null,
  profile: null,
  account: null,
  role: null,
  plans: [],
  projects: [],
  rivals: [],
  sites: [],
  projectId: null,
};

const PROJECT_KEY = 'cs-project';

export async function refresh() {
  if (!state.user) return;
  const data = await loadAll(state.user.id);
  Object.assign(state, data);
  let saved = null;
  try { saved = localStorage.getItem(PROJECT_KEY); } catch {}
  const ids = state.projects.map((p) => p.id);
  state.projectId = ids.includes(state.projectId) ? state.projectId : ids.includes(saved) ? saved : ids[0] ?? null;
}

export function selectProject(id) {
  state.projectId = id;
  try { localStorage.setItem(PROJECT_KEY, id); } catch {}
}

export const project = () => state.projects.find((p) => p.id === state.projectId) ?? null;
export const plan = () => state.plans.find((p) => p.id === state.account?.plan) ?? null;
export const rivalsOf = (projectId) => state.rivals.filter((r) => r.project_id === projectId).map((r) => r.host);
export const siteStatus = (host) => state.sites.find((s) => s.host === host) ?? null;
export const isAgency = () => state.account?.kind === 'agency';
/** Plans for agencies (Agency, CompSpy AI Agency). Works before the for_agency column exists, too. */
export const agencyPlan = (p) => p?.for_agency ?? p?.id === 'agency';
/** The plans this account can choose between: agency plans for agencies, the others for businesses. */
export const plansForKind = (kind) => state.plans.filter((p) => (kind === 'agency') === agencyPlan(p));
/** CompSpy AI plans: AI visibility only, no price or ad tracking. */
export const aiOnly = () => (plan()?.product ?? (state.account?.plan?.startsWith('ai_') ? 'ai' : 'spy')) === 'ai';
export const isOwner = () => state.role === 'owner';

export function trialDaysLeft() {
  const a = state.account;
  if (!a || a.status !== 'trialing' || !a.trial_ends_at) return null;
  return Math.max(0, Math.ceil((Date.parse(a.trial_ends_at) - Date.now()) / 86_400_000));
}

/** False once a trial has ended or the subscription was cancelled: the job stops reading the sites. */
export function accountActive() {
  const a = state.account;
  if (!a) return false;
  if (a.status === 'active' || a.status === 'past_due') return true;
  return a.status === 'trialing' && Date.parse(a.trial_ends_at) > Date.now();
}
