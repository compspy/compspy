// Vercel Function for the CompSpy connector and its OAuth endpoints.
import { handleMcp, mcpStore } from '../lib/mcp-handler.js';

function handle(request) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, MCP_OFF } = process.env;
  return handleMcp(request, {
    rpc: SUPABASE_URL && SUPABASE_SECRET_KEY ? mcpStore(SUPABASE_URL, SUPABASE_SECRET_KEY) : undefined,
    off: MCP_OFF === '1',
  });
}

export { handle as GET, handle as POST, handle as OPTIONS, handle as DELETE };
