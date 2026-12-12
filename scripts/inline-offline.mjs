import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve('dist-offline');
let html = await readFile(path.join(output, 'index.html'), 'utf8');

html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>/gi, '');

const cssTags = [...html.matchAll(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi)];
for (const match of cssTags) {
  const assetPath = path.join(output, match[1].replace(/^\.\//, '').replace(/^\//, ''));
  const css = (await readFile(assetPath, 'utf8')).replace(/@import\s+url\([^)]*fonts\.googleapis\.com[^)]*\);?/gi, '');
  html = html.replace(match[0], '<style>\n' + css + '\n</style>');
}

const jsTags = [...html.matchAll(/<script\b[^>]*src=["']([^"']+\.js)["'][^>]*><\/script>/gi)];
if (jsTags.length !== 1) throw new Error('Esperava exatamente um bundle JavaScript para gerar o HTML offline autônomo.');
for (const match of jsTags) {
  const assetPath = path.join(output, match[1].replace(/^\.\//, '').replace(/^\//, ''));
  const js = await readFile(assetPath, 'utf8');
  html = html.replace(match[0], '<script type="module">\n' + js + '\n</script>');
}

const documentHead = html.slice(0, html.indexOf('<script type="module">'));
if (/<link\b[^>]*href=["'](?:\.\/)?assets\//i.test(documentHead)) {
  throw new Error('Ainda existem referências externas a folhas de estilo; o HTML não está autônomo.');
}
if (html.includes('rljupoyigwqdwtjbqusu.supabase.co') || html.includes('sb_publishable_83-jFhV4ILNGXGp0sH_q8Q_P7sadK_L') || html.includes('fonts.googleapis.com')) {
  throw new Error('O pacote offline ainda contém referência ao Supabase de produção ou a fonte remota.');
}
await writeFile(path.join(output, 'index.html'), html, 'utf8');
console.log('WITAFARMA Offline gerado em um único index.html autônomo.');
