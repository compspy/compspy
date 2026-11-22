// Vercel Function: POST /api/free-check. The logic lives in lib/free-check-handler.js.
import { handleFreeCheck } from '../lib/free-check-handler.js';
import { envFrom } from '../lib/store.js';

export function POST(request) {
  return handleFreeCheck(request, envFrom(process.env));
}
