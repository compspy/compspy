// Vercel Function: GET /api/ai-plugin?key=... The personal WordPress plugin download. Logic in lib/ai-plugin.js.
import { handleAiPlugin } from '../lib/ai-plugin.js';

export function GET(request) {
  return handleAiPlugin(request);
}
