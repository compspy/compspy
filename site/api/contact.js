// Vercel Function: POST /api/contact. The logic lives in lib/contact-handler.js.
import { handleContact } from '../lib/contact-handler.js';

export function POST(request) {
  return handleContact(request, process.env);
}
