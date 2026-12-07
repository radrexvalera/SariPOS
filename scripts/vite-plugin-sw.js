// Emits /sw.js at build time with the exact list of built files to precache
// (small and dependency-free instead of a PWA framework). The face models in
// /models are left out: they are large and only the time clock needs them, so
// the service worker caches them the first time they are used.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SKIP = [/\.map$/, /^sw\.js$/, /^_headers$/, /^_redirects$/, /^models\//];

function listFiles(dir, root = dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full, root) : [relative(root, full).split(sep).join('/')];
  });
}

export function serviceWorker(templatePath) {
  let config;
  return {
    name: 'sarappos-service-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { config = c; },
    generateBundle(_options, bundle) {
      const publicFiles = config.publicDir ? listFiles(config.publicDir) : [];
      const files = [...new Set([...Object.keys(bundle), ...publicFiles])].filter((f) => !SKIP.some((re) => re.test(f))).sort();
      // Content-addressed: any change to any built file makes a new version.
      const hash = createHash('sha256');
      for (const f of files) {
        const item = bundle[f];
        hash.update(f);
        if (item?.type === 'chunk') hash.update(item.code);
        else if (item?.type === 'asset') hash.update(typeof item.source === 'string' ? item.source : Buffer.from(item.source));
        else hash.update(readFileSync(join(config.publicDir, f)));
      }
      const template = readFileSync(templatePath, 'utf8');
      if (!template.includes("const VERSION = '__VERSION__'") || !template.includes('const PRECACHE = __PRECACHE__')) {
        throw new Error('Service worker template is missing its VERSION / PRECACHE placeholders');
      }
      const source = template
        .replace("const VERSION = '__VERSION__'", `const VERSION = ${JSON.stringify(hash.digest('hex').slice(0, 12))}`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(files.map((f) => `/${f}`), null, 2)}`);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
