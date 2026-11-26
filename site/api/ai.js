// Vercel Function: GET /api/ai?key=...&file=... (also /ai/<key>/<file>, see vercel.json). Logic in lib/ai-handler.js.
import { aiStore, handleAiFile } from '../lib/ai-handler.js';

export function GET(request) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return handleAiFile(request, { AI: url && key ? aiStore(url, key) : undefined, OFF: process.env.AI_PLUGINS_OFF === '1' });
}
