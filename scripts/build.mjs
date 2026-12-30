// Builds publish/ via `orc publish`, then overlays the custom mobile/WebView + Main Menu web shell from web/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  process.argv[2],
  process.env.ORC_CLI,
  path.resolve(root, '../orc-blood/cli/orc.mjs'),
  '/tmp/orc-blood/cli/orc.mjs',
].filter(Boolean);

const orc = candidates.find((p) => fs.existsSync(p));
if (!orc) {
  console.error('Could not find orc.mjs. Pass its path as an argument or set ORC_CLI.');
  process.exit(1);
}

console.log(`Running orc publish using ${orc}...`);
execFileSync(process.execPath, [orc, 'publish'], { cwd: root, stdio: 'inherit' });

const webDir = path.join(root, 'web');
const publishDir = path.join(root, 'publish');

// Extract the generated <title> and <script type="application/json" id="orc-files">...</script> from orc's index.html.
const generatedHtml = fs.readFileSync(path.join(publishDir, 'index.html'), 'utf8');
const titleMatch = /<title>[^<]*<\/title>/.exec(generatedHtml);
const filesMatch = /<script type="application\/json" id="orc-files">[\s\S]*?<\/script>/.exec(generatedHtml);

for (const entry of fs.readdirSync(webDir, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const src = path.join(webDir, entry.name);
  const dst = path.join(publishDir, entry.name);
  if (entry.name === 'index.html') {
    let html = fs.readFileSync(src, 'utf8');
    if (titleMatch) html = html.replace(/<title>[^<]*<\/title>/, () => titleMatch[0]);
    const extra = ['<link rel="license" href="licences.html">', '<link rel="icon" href="data:,">'];
    if (filesMatch) extra.push(filesMatch[0]);
    html = html.replace(/<\/title>/, () => `</title>\n${extra.join('\n')}`);
    fs.writeFileSync(dst, html);
  } else {
    fs.copyFileSync(src, dst);
  }
}

console.log('Applied mobile WebView & main menu web overlay to publish/.');
