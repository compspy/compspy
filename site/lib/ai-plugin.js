// GET /api/ai-plugin?key=<site_key>[&platform=opencart]: the CompSpy AI WordPress plugin (or OpenCart extension) as a
// .zip, with the business's site key inside, so installing it is the only step. The key is public by design
// (see ai-handler.js).
import { OPENCART_FILES, PLUGIN_FILES } from './wp-plugin-files.js';
import { zip } from './zip.js';

const keyFile = (key) => `<?php\n// Your CompSpy site key, added when you downloaded this.\nreturn '${key}';\n`;

/** WordPress: a compspy-ai/ folder. */
export function pluginZip(key) {
  const files = Object.entries(PLUGIN_FILES).map(([name, data]) => ({ name: `compspy-ai/${name}`, data }));
  files.push({ name: 'compspy-ai/site-key.php', data: keyFile(key).replace('<?php\n', "<?php\ndefined( 'ABSPATH' ) || exit;\n") });
  return zip(files);
}

/** OpenCart: install.xml plus upload/ at the top, as OpenCart's Extension Installer expects (.ocmod.zip). */
export function opencartZip(key) {
  const files = Object.entries(OPENCART_FILES).map(([name, data]) => ({ name, data }));
  files.push({ name: 'upload/system/library/compspy_ai_key.php', data: keyFile(key) });
  return zip(files);
}

export function handleAiPlugin(request) {
  const q = new URL(request.url).searchParams;
  const key = q.get('key') ?? '';
  if (!/^[a-f0-9]{64}$/.test(key)) {
    return new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const oc = q.get('platform') === 'opencart';
  return new Response(oc ? opencartZip(key) : pluginZip(key), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${oc ? 'compspy-ai.ocmod.zip' : 'compspy-ai.zip'}"`,
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
    },
  });
}
