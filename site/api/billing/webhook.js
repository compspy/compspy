// Vercel Function: POST /api/billing/webhook. The logic lives in lib/billing.js.
import { handleWebhook } from '../../lib/billing.js';

export function POST(request) {
  return handleWebhook(request, process.env);
}
