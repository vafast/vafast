import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const pkg = JSON.parse(readFileSync('package.json'))
const { name, version } = pkg
const tag = 'v' + version
const repo = name.replace('@vafast/', 'vafast-')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const mode = process.argv[2]

function check() {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  assert.equal(process.env.GITHUB_REPOSITORY, 'vafast/' + repo)
  assert.equal(process.env.GITHUB_REF, 'refs/tags/' + tag)
  assert.equal(pkg.repository.url, 'git+https://github.com/vafast/' + repo + '.git')
  const lock = JSON.parse(readFileSync('package-lock.json')).packages['']
  assert.equal(lock.name, name)
  assert.equal(lock.version, version)
  git('merge-base', '--is-ancestor', 'HEAD', 'origin/main')
}

async function metadata() {
  const url = 'https://registry.npmjs.org/' + name.replace('/', '%2f') + '/' + version + '?t=' + Date.now()
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (response.status === 404) return null
  assert.ok(response.ok, 'npm registry returned ' + response.status)
  return response.json()
}

function notes() {
  const path = 'CHANGELOG.md'
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '# ' + name + '\n'
  const versionHeader = '## [' + version + ']'
  const existing = text.split(/(?=^## )/m).find(section => section.startsWith(versionHeader))
  let body = existing?.split('\n').slice(1).join('\n').trim()
  if (!existing) {
    const prev = git('describe', '--tags', '--match', 'v[0-9]*', '--always', '--abbrev=0', mode === 'version' ? 'HEAD' : 'HEAD^')
    const commits = git('log', '--no-merges', '--format=%s', prev + '..HEAD')
      .split('\n').filter(line => line && !/^chore(\(release\))?: (release|update changelog|v\d)/i.test(line))
    body = commits.map(line => '- ' + line).join('\n') || '- ' + name + ' ' + version
    const date = git('show', '-s', '--format=%cs', 'HEAD')
    const header = text.startsWith('# ' + name + '\n') ? '# ' + name : '# 变更日志'
    const rest = text.startsWith(header + '\n') ? text.slice(header.length).trim() : text.trim()
    writeFileSync(path, header + '\n\n' + versionHeader + ' - ' + date + '\n\n' + body + '\n\n' + rest + (rest ? '\n' : ''))
  }
  assert.ok(body)
  if (mode === 'notes') writeFileSync(join(process.env.RUNNER_TEMP, 'notes.md'), body + '\n')
}

if (mode === 'tag') {
  assert.equal(git('status', '--porcelain'), '', 'Commit changes before tagging')
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0], git('rev-parse', 'HEAD'))
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(await metadata(), null, 'Version already published')
  git('tag', tag)
  git('push', 'origin', 'refs/tags/' + tag)
} else if (mode === 'check') {
  check()
} else if (mode === 'version' || mode === 'notes') {
  notes()
} else if (mode === 'publish') {
  check()
  const archive = join(process.env.RUNNER_TEMP, 'package.tgz')
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64')
  const current = await metadata()
  if (!current) {
    execFileSync('npm', ['publish', archive, '--ignore-scripts', '--access=public', '--provenance'], { stdio: 'inherit' })
  }
  let published = current
  for (let i = 0; i < 60 && !published; i++) {
    await sleep(5000)
    published = await metadata()
  }
  assert.ok(published, 'Timed out waiting for npm registry metadata')
  assert.equal(published.dist.integrity, integrity, 'Published tarball differs from the verified artifact')
  const cwd = mkdtempSync(join(tmpdir(), 'npm-smoke-'))
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}')
  const packages = [name + '@' + version]
  if (name !== 'vafast') packages.push('vafast@' + pkg.devDependencies.vafast)
  // Registry metadata and tarballs can appear on different CDN schedules.
  for (let attempt = 0; ; attempt++) {
    try {
      execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-online', ...packages], { cwd, encoding: 'utf8' })
      break
    } catch (error) {
      if (attempt >= 30 || !/E404|ETARGET/.test(error.stderr)) throw error
      await sleep(10000)
    }
  }
  const installed = JSON.parse(readFileSync(join(cwd, 'package-lock.json')))
  assert.equal(installed.packages['node_modules/' + name].integrity, integrity)
  const test = "import * as mod from " + JSON.stringify(name) + "; if(!Object.keys(mod).length) throw Error('empty exports')"
  for (const runtime of ['node', 'bun']) execFileSync(runtime, [...(runtime === 'node' ? ['--input-type=module'] : []), '--eval', test], { cwd, stdio: 'inherit' })
} else throw Error('Unknown release step')
