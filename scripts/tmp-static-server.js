// Temporary local static server used only for verifying the certificate pages.
// Serves app/static at / (mirrors FastAPI's StaticFiles mount at "/").
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'app', 'static');
const demoDir = path.join(__dirname, '..');
const port = Number(process.env.PORT || 8011);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let file;
    if (urlPath.startsWith('/demo/')) {
      file = path.join(demoDir, urlPath.slice('/demo/'.length));
    } else {
      file = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
    }
    if (!file.startsWith(demoDir) && !file.startsWith(root)) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('not found: ' + urlPath);
      }
      res.writeHead(200, {
        'Content-Type':
          types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      });
      res.end(data);
    });
  })
  .listen(port, '127.0.0.1', () =>
    console.log('static server on http://127.0.0.1:' + port),
  );
