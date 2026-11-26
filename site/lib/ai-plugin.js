// GET /api/ai-plugin?key=<site_key>: the CompSpy AI WordPress plugin as a .zip, with the business's site key inside
// (compspy-ai/site-key.php), so installing it is the only step. The key is public by design (see ai-handler.js).
import { PLUGIN_FILES } from './wp-plugin-files.js';
import { zip } from './zip.js';

export function pluginZip(key) {
  const files = Object.entries(PLUGIN_FILES).map(([name, data]) => ({ name: `compspy-ai/${name}`, data }));
  files.push({ name: 'compspy-ai/site-key.php', data: `<?php\n// Your CompSpy site key, added when you downloaded the plugin.\ndefined( 'ABSPATH' ) || exit;\nreturn '${key}';\n` });
  return zip(files);
}

export function handleAiPlugin(request) {
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (!/^[a-f0-9]{64}$/.test(key)) {
    return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  return new Response(pluginZip(key), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="compspy-ai.zip"',
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
    },
  });
}
