// Loaded into the measured server with NODE_OPTIONS (checkpoint.mjs does it): answers what the process has used, on a loopback port of its
// own. The application is not changed and does not know it is there.
//
//   GET /usage     processor milliseconds since the start, resident memory and used heap in megabytes
//   GET /settled   the same after a full garbage collection: what is really kept
import http from 'node:http'
import v8 from 'node:v8'
import vm from 'node:vm'

const port = Number(process.env.PERF_PROBE_PORT ?? 0)
if (port) {
  const mb = (bytes) => Math.round(bytes / 1048576 * 10) / 10
  const usage = () => { const cpu = process.cpuUsage(), memory = process.memoryUsage(); return { cpu: Math.round((cpu.user + cpu.system) / 1000), rss: mb(memory.rss), heap: mb(memory.heapUsed), external: mb(memory.external), uptime: Math.round(process.uptime()) } }
  let collect = null
  const server = http.createServer((request, response) => {
    if (request.url === '/settled') {
      if (!collect) { v8.setFlagsFromString('--expose_gc'); collect = vm.runInNewContext('gc') }
      collect(); collect()
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(usage()))
  })
  // A build worker or a wrapper that also loads this finds the port taken and goes without.
  server.on('error', () => {})
  server.listen(port, '127.0.0.1')
  server.unref()
}
