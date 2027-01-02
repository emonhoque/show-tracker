// Everything the ledger knows about the PWA it reads from Git objects, never from the working tree: a baseline is a commit,
// so the same command gives the same answer on any branch and any machine.
import { execFileSync } from 'node:child_process'

export class Repo {
  constructor(dir) { this.dir = dir }

  git(args, input) {
    return execFileSync('git', ['-C', this.dir, ...args], { input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] })
  }
  text(args) { return this.git(args).toString('utf8').trim() }

  /** The full hash of a commit, or an error that says what to do. */
  commit(ref) {
    try { return this.text(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) } catch {
      throw new Error(`Git does not know the commit "${ref}". Fetch it first: git fetch origin ${ref}`)
    }
  }
  has(commit) { try { this.git(['cat-file', '-e', `${commit}^{commit}`]); return true } catch { return false } }

  /** path -> object id of every file of a commit; folders are included with a trailing slash. */
  tree(commit) {
    const files = new Map()
    for (const line of this.git(['ls-tree', '-r', '-t', '-z', commit]).toString('utf8').split('\0')) {
      const at = line.indexOf('\t')
      if (at < 0) continue
      const [, type, id] = line.slice(0, at).split(' ')
      files.set(line.slice(at + 1) + (type === 'tree' ? '/' : ''), id)
    }
    return files
  }

  /** object id -> text, in one Git process. */
  read(ids) {
    const wanted = [...new Set(ids)]
    const out = new Map()
    if (!wanted.length) return out
    const data = this.git(['cat-file', '--batch'], wanted.join('\n') + '\n')
    let at = 0
    for (const id of wanted) {
      const end = data.indexOf(10, at)
      const size = Number(data.toString('utf8', at, end).split(' ')[2])
      if (!Number.isInteger(size)) throw new Error(`Git has no object ${id}`)
      out.set(id, data.toString('utf8', end + 1, end + 1 + size))
      at = end + 1 + size + 1
    }
    return out
  }

  /** Added, modified, deleted and renamed files between two commits. */
  changes(from, to) {
    const parts = this.git(['diff', '--name-status', '-z', '--find-renames=50%', '-l0', from, to]).toString('utf8').split('\0')
    const found = []
    for (let i = 0; parts[i]; ) {
      const kind = parts[i++][0]
      if (kind === 'R' || kind === 'C') { const old = parts[i++]; found.push({ kind: kind === 'R' ? 'renamed' : 'added', from: kind === 'R' ? old : undefined, path: parts[i++] }) }
      else found.push({ kind: { A: 'added', D: 'deleted' }[kind] ?? 'modified', path: parts[i++] })
    }
    return found
  }

  /** The last commit of this branch that touched any of the paths; null while none is committed. */
  lastCommit(paths) { return this.text(['log', '-1', '--format=%H', '--', ...paths]) || null }
  /** Whether the working tree holds changes to the paths that no commit has. */
  dirty(paths) { return this.text(['status', '--porcelain', '--', ...paths]) !== '' }
}
