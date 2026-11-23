// Vercel Function: POST /api/billing/portal. The logic lives in lib/billing.js.
import { handlePortal } from '../../lib/billing.js';

export function POST(request) {
  return handlePortal(request, process.env);
}
