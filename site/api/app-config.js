// Vercel Function: GET /api/app-config. What the customer app needs to start: the Supabase address and its
// public (publishable) key, which only reach what the database rules allow, and the public key for push.
// All three are public by design; they live in Vercel's settings so nothing is hard-coded in the repo.
export function GET() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  const body = supabaseUrl && supabaseKey
    ? { supabaseUrl, supabaseKey, vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null, billing: process.env.BILLING_ENABLED === '1' }
    : { error: 'not_configured' };
  return new Response(JSON.stringify(body), {
    status: supabaseUrl && supabaseKey ? 200 : 503,
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' },
  });
}
