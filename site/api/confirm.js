// Vercel Function: POST /api/confirm. The logic lives in lib/confirm-handler.js.
import { handleConfirm } from '../lib/confirm-handler.js';
import { envFrom } from '../lib/store.js';

export function POST(request) {
  return handleConfirm(request, envFrom(process.env));
}
