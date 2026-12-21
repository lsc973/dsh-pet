// 诊断接收器：桥接插件的页面半在「连 require 都拿不到」时无法写任何文件，
// 但可以向本机回环地址发一个同步请求。这个小服务只做一件事：把收到的文本追加到
// %TEMP%\pet-diag-sink\<日期>.log，方便事后查看页面侧到底报了什么。
//
// 用法：node pet-diag-sink.cjs [端口] [输出目录]
// 默认端口 47812，默认目录 %TEMP%\pet-diag-sink。
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const port = Number(process.argv[2] || 47812)
const outDir = process.argv[3] || path.join(process.env.TEMP || '.', 'pet-diag-sink')
fs.mkdirSync(outDir, { recursive: true })

const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', chunk => chunks.push(chunk))
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8').trim()
    if (body) {
      const file = path.join(outDir, new Date().toISOString().slice(0, 10) + '.log')
      fs.appendFileSync(file, body + '\n', 'utf8')
      process.stdout.write('[diag] ' + body.split('\n')[0].slice(0, 300) + '\n')
    }
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' })
    res.end()
  })
})

// 预检请求（若页面将来改用 fetch）也要放行。
server.on('request', (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' })
    res.end()
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log('pet-diag-sink listening on http://127.0.0.1:' + port + ' -> ' + outDir)
})
