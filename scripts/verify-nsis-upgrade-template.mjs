#!/usr/bin/env node
/**
 * Static checks for the custom NSIS template / hooks used by in-place upgrades.
 * Runs on any OS; does not execute Windows installers.
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const template = resolve(root, 'src-tauri/windows/installer.nsi')
const hooks = resolve(root, 'src-tauri/windows/installer-hooks.nsh')
const conf = resolve(root, 'src-tauri/tauri.conf.json')
const ico = resolve(root, 'src-tauri/icons/icon.ico')

function fail(msg) {
  console.error(`FAIL: ${msg}`)
  process.exitCode = 1
}

function ok(msg) {
  console.log(`OK: ${msg}`)
}

for (const p of [template, hooks, conf, ico]) {
  if (!existsSync(p)) fail(`missing ${p}`)
}

const nsi = readFileSync(template, 'utf8')
const nsh = readFileSync(hooks, 'utf8')
const json = JSON.parse(readFileSync(conf, 'utf8'))

// Custom template must match @tauri-apps/cli 2.12.x handlebars vars (no installer_target yet).
if (nsi.includes('Target {{installer_target}}') || nsi.includes('Unicode {{unicode}}')) {
  fail('installer.nsi uses newer-than-2.12.4 NSIS Target/Unicode placeholders')
} else if (!nsi.startsWith('Unicode true')) {
  fail('installer.nsi should start with stock 2.12.x `Unicode true`')
} else ok('template matches Tauri CLI 2.12.x NSIS header')

if (!nsi.includes('Function PageReinstallGitx')) fail('installer.nsi missing PageReinstallGitx')
else ok('PageReinstallGitx present')

if (!nsi.includes('StrCpy $UpdateMode 1')) fail('installer.nsi does not force UpdateMode')
else ok('UpdateMode forced for existing installs')

if (!nsi.includes('Page custom PageReinstallGitx PageLeaveReinstall')) {
  fail('installer.nsi still wires stock PageReinstall')
} else ok('custom reinstall page wired')

if (!nsi.includes('${OrIf} $UpdateMode = 1') || !nsi.includes('Call CreateOrUpdateDesktopShortcut')) {
  fail('installer.nsi should refresh desktop shortcut on UpdateMode')
} else ok('desktop shortcut refresh on UpdateMode')

if (!nsh.includes('SHChangeNotify')) fail('hooks missing SHChangeNotify')
else ok('POSTINSTALL SHChangeNotify present')

if (!nsh.includes('taskkill /F /IM gitx.exe')) fail('hooks missing gitx.exe taskkill')
else ok('taskkill for gitx.exe present')

const nsis = json?.bundle?.windows?.nsis
if (nsis?.template !== './windows/installer.nsi') fail(`template config is ${nsis?.template}`)
else ok('tauri.conf.json points at custom template')

if (nsis?.installerIcon !== './icons/icon.ico') fail(`installerIcon is ${nsis?.installerIcon}`)
else ok('installerIcon set to icon.ico')

if (json?.bundle?.windows?.wix?.upgradeCode !== '5f8bd13a-534a-58f2-aeea-356ca65c140c') {
  fail('wix upgradeCode drifted')
} else ok('wix upgradeCode pinned')

if (process.exitCode) {
  console.error('verify-nsis-upgrade-template: FAILED')
  process.exit(process.exitCode)
}
console.log('verify-nsis-upgrade-template: PASSED')
