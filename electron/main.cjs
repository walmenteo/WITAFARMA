const { app, Menu, Tray, nativeImage, shell, dialog } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

let server = null;
let tray = null;
let appUrl = null;
let isQuitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (appUrl) shell.openExternal(appUrl).catch(() => {});
  });

  app.whenReady().then(startWitafarma).catch(async (error) => {
    await dialog.showMessageBox({
      type: 'error',
      title: 'WITAFARMA',
      message: 'Não foi possível iniciar o servidor local.',
      detail: error?.stack || String(error)
    });
    app.quit();
  });
}

function getDistDirectory() {
  return path.join(app.getAppPath(), 'dist');
}

function sendFile(req, res, filePath) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Arquivo não encontrado.');
      return;
    }

    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': data.length
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

function createLocalServer() {
  const distRoot = path.resolve(getDistDirectory());

  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400);
      res.end('Requisição inválida.');
      return;
    }

    if (pathname === '/__witafarma_health') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('ok');
      return;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const resolvedPath = path.resolve(distRoot, relativePath);

    if (resolvedPath !== distRoot && !resolvedPath.startsWith(distRoot + path.sep)) {
      res.writeHead(403);
      res.end('Acesso negado.');
      return;
    }

    fs.stat(resolvedPath, (error, stats) => {
      if (!error && stats.isFile()) {
        sendFile(req, res, resolvedPath);
        return;
      }

      if (!path.extname(pathname)) {
        sendFile(req, res, path.join(distRoot, 'index.html'));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Página ou arquivo não encontrado.');
    });
  });
}

async function startWitafarma() {
  const indexFile = path.join(getDistDirectory(), 'index.html');
  if (!fs.existsSync(indexFile)) {
    throw new Error('Os arquivos do WITAFARMA não foram encontrados. O pacote pode estar incompleto.');
  }

  server = createLocalServer();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  appUrl = 'http://' + HOST + ':' + address.port + '/';
  await shell.openExternal(appUrl);
  createTray();
}

function createTray() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="8" fill="#247fc1"/><path d="M16 7v18M7 16h18" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>';
  const icon = nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
  tray = new Tray(icon);
  tray.setToolTip('WITAFARMA — servidor local ativo');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Abrir WITAFARMA no navegador',
      click: () => {
        if (appUrl) shell.openExternal(appUrl).catch(() => {});
      }
    },
    { type: 'separator' },
    {
      label: 'Encerrar WITAFARMA',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]));
  tray.on('double-click', () => {
    if (appUrl) shell.openExternal(appUrl).catch(() => {});
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  if (server) {
    server.close();
    server = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
});
