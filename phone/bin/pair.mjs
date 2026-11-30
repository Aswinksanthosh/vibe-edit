#!/usr/bin/env node
// Pairs a phone for Vibe Edit: prints a QR code (and opens it as a page). Pair-Phone.cmd runs this.   node bin/pair.mjs [phone name]
import { execFile } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { createAuth } from '../src/auth.mjs'
import { loadConfig, saveConfig } from '../src/config.mjs'
import { listAddresses, phoneUrl } from '../src/net.mjs'
import { dataPaths } from '../src/paths.mjs'
import { qrToConsole, qrToSvg } from '../src/qr.mjs'
import { existsSync } from 'node:fs'

const paths = dataPaths()
if (!existsSync(paths.config)) saveConfig(paths.config, {})
const config = loadConfig(paths.config)
const addresses = listAddresses(networkInterfaces())
const probe = phoneUrl(addresses, config.port, 'x', config.allow)
if (!probe) {
  console.log('\n  No Tailscale address found. Open the Tailscale app, sign in, and run Pair-Phone.cmd again.\n')
  process.exit(1)
}
const { key } = createAuth({ file: paths.phones }).add(process.argv.slice(2).join(' ').trim() || 'Phone')
const url = phoneUrl(addresses, config.port, key, config.allow)

console.log('\n  Scan this with your phone camera (the phone needs the Tailscale app, signed in):\n')
console.log(qrToConsole(url))
console.log(`\n  Or open this link on the phone:\n  ${url}\n`)
writeFileSync(paths.pairPage, `<!doctype html><meta charset="utf-8"><title>Pair</title><body style="font-family:sans-serif;text-align:center"><h2>Scan with your phone</h2><div style="width:320px;margin:auto">${qrToSvg(url)}</div><p>This page is deleted when you press Enter in the black window.</p>`)
if (process.platform === 'win32') execFile('cmd.exe', ['/c', 'start', '', paths.pairPage], { windowsHide: true }, () => {})
const rl = createInterface({ input: process.stdin, output: process.stdout })
rl.question('  Press Enter when the phone shows the page (this deletes the pairing page)... ', () => {
  rmSync(paths.pairPage, { force: true })
  rl.close()
})
