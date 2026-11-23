// Vercel Function: POST /api/billing/checkout. The logic lives in lib/billing.js.
import { handleCheckout } from '../../lib/billing.js';

export function POST(request) {
  return handleCheckout(request, process.env);
}
