import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve('dist-offline');
let html = await readFile(path.join(output, 'index.html'), 'utf8');

html = html.replace(/<link\\b[^>]*rel=[\"']modulepreload[\"'][^>]*>/gi, '');\n\nconst cssTags = [...html.matchAll(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi)];
for (const match of cssTags) {
  const assetPath = path.join(output, match[1].replace(/^\.\//, '').replace(/^\//, ''));
  const css = await readFile(assetPath, 'utf8');
  html = html.replace(match[0], '<style>\n' + css + '\n</style>');
}

const jsTags = [...html.matchAll(/<script\b[^>]*src=["']([^"']+\.js)["'][^>]*><\/script>/gi)];
if (jsTags.length !== 1) throw new Error('Esperava exatamente um bundle JavaScript para gerar o HTML offline autônomo.');
for (const match of jsTags) {
  const assetPath = path.join(output, match[1].replace(/^\.\//, '').replace(/^\//, ''));
  const js = await readFile(assetPath, 'utf8');
  html = html.replace(match[0], '<script type="module">\n' + js + '\n</script>');
}

if (/<(script|link)[^>]+(?:src|href)=["'](?:\.\/)?assets\//i.test(html)) {
  throw new Error('Ainda existem referências externas a assets; o HTML não está autônomo.');
}
await writeFile(path.join(output, 'index.html'), html, 'utf8');
console.log('WITAFARMA Offline gerado em um único index.html autônomo.');
