// When a visitor arrives from an AI assistant (ChatGPT, Perplexity, Claude, Gemini, Copilot...), keep that
// source in the URL of links to other compspy pages (?src=chatgpt.com) and in a hidden field of the free-check
// form, so a free-check request can be counted as coming from AI. Nothing is stored on the device and nothing
// happens for other visitors. The server only accepts known AI hosts (site/lib/ai-traffic.js).
const AI = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com', 'copilot.cloud.microsoft', 'chat.deepseek.com', 'grok.com', 'meta.ai', 'chat.mistral.ai', 'you.com'];

function known(value) {
  if (!value) return null;
  let host = value.toLowerCase();
  try {
    if (host.includes('/')) host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  return AI.find((h) => host === h || host.endsWith(`.${h}`)) || null;
}

const params = new URLSearchParams(location.search);
const src = known(params.get('src')) || known(params.get('utm_source')) || (document.referrer && known(document.referrer));

if (src) {
  for (const a of document.querySelectorAll('a[href^="/"]')) {
    const href = a.getAttribute('href');
    if (href.startsWith('/app/') || /\.(pdf|png|svg)$/.test(href.split(/[?#]/)[0])) continue;
    const url = new URL(href, location.origin);
    url.searchParams.set('src', src);
    a.setAttribute('href', url.pathname + url.search + url.hash);
  }
  const form = document.getElementById('lead');
  if (form) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'ai_source';
    input.value = src;
    form.append(input);
  }
}
