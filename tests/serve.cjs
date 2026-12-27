const { createReadStream } = require('node:fs')
const { stat } = require('node:fs/promises')
const { createServer } = require('node:http')
const { extname, resolve, sep } = require('node:path')

const root = resolve(__dirname, '../public')
const contentTypes = {
    '.css': 'text/css',
    '.html': 'text/html',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript',
}

createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    const file = resolve(root, pathname === '/' ? 'index.html' : `.${pathname}`)
    if (file.startsWith(root + sep) && (await stat(file).catch(() => null))?.isFile()) {
        response.setHeader('Content-Type', contentTypes[extname(file)] ?? 'application/octet-stream')
        createReadStream(file).pipe(response)
    } else {
        response.writeHead(404).end()
    }
}).listen(4173, '127.0.0.1')
