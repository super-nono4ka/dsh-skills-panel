/**
 * dsh-skills-panel — host half.
 *
 * Serves the Skills settings panel API:
 *   POST /skills-panel/api/list      list filesystem + embedded skills
 *   POST /skills-panel/api/toggle    disable / enable a filesystem skill
 *   POST /skills-panel/api/delete    move a filesystem skill to .trash
 *   POST /skills-panel/api/moveUser  move a project skill to the user root
 *   POST /skills-panel/api/analyze   scan a GitHub URL for SKILL.md files
 *   POST /skills-panel/api/install   fetch + static-scan + write a skill
 *   POST /skills-panel/api/ask       answer a question about a skill via LLM
 *
 * All comments are in English (project requirement).
 */
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'

export const inject = ['webServer', 'skills', 'llm', 'agentDefaultModel', 'workspaceRegistry']

const API_PREFIX = '/skills-panel/api'
const SKILL_FILE = 'SKILL.md'
const DISABLED_DIR = '.disabled'
const TRASH_DIR = '.trash'
const MAX_BODY_BYTES = 1024 * 1024
const MAX_FILE_BYTES = 512 * 1024
const MAX_FILES_PER_SKILL = 200

/** Harness home: the configured DSH_HOME or the default ~/.dsh. */
function dshHome() {
  const env = process.env.DSH_HOME
  return env !== undefined && env.trim() !== '' ? env : path.join(os.homedir(), '.dsh')
}

/** The user-scoped skills root. */
function userSkillRoot() {
  return path.join(dshHome(), 'skills')
}

/** Minimal YAML frontmatter reader (name/description are all the panel needs). */
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (match === null) return {}
  const out = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (m === null) continue
    let value = m[2].trim()
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1)
    }
    out[m[1]] = value
  }
  return out
}

async function statSafe(target) {
  try {
    return await fsp.stat(target)
  } catch {
    return null
  }
}

/** Read a bounded JSON request body. */
async function readJson(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('request body is too large'), { status: 413 })
    }
    chunks.push(chunk)
  }
  if (total === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function fail(res, status, message) {
  sendJson(res, status, { ok: false, error: message })
}

/** Resolve a path inside an allowed root, or null when it escapes. */
function resolveWithin(root, candidate) {
  const absRoot = path.resolve(root)
  const abs = path.resolve(candidate)
  if (abs === absRoot) return abs
  if (!abs.startsWith(absRoot + path.sep)) return null
  return abs
}

/** Read one skill entry: a directory with SKILL.md, or a flat <name>.md file. */
async function readSkillEntry(entryPath, meta) {
  const stat = await statSafe(entryPath)
  if (stat === null) return null
  let dir
  let file
  if (stat.isDirectory()) {
    dir = entryPath
    file = path.join(entryPath, SKILL_FILE)
  } else if (stat.isFile() && entryPath.toLowerCase().endsWith('.md')) {
    dir = path.dirname(entryPath)
    file = entryPath
  } else {
    return null
  }
  const fileStat = await statSafe(file)
  if (fileStat === null || !fileStat.isFile()) return null
  let text
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch {
    return null
  }
  const frontmatter = parseFrontmatter(text)
  return {
    id: file,
    name: frontmatter.name !== undefined && frontmatter.name !== '' ? frontmatter.name : path.basename(dir),
    description: frontmatter.description !== undefined ? frontmatter.description : '',
    scope: meta.scope,
    project: meta.project !== undefined ? meta.project : null,
    root: meta.root,
    dir,
    file,
    disabled: meta.disabled === true,
    deletable: true,
    movable: meta.scope === 'project',
    flat: path.resolve(file) !== path.resolve(path.join(dir, SKILL_FILE)),
  }
}

/** Scan one skills root (active entries and the root's .disabled folder). */
async function scanRoot(root, meta) {
  const out = []
  const rootStat = await statSafe(root)
  if (rootStat === null || !rootStat.isDirectory()) return out
  let names
  try {
    names = await fsp.readdir(root)
  } catch {
    return out
  }
  for (const name of names) {
    if (name === DISABLED_DIR || name === TRASH_DIR || name.startsWith('.')) continue
    const entry = await readSkillEntry(path.join(root, name), { ...meta, root, disabled: false })
    if (entry !== null) out.push(entry)
  }
  const disabledRoot = path.join(root, DISABLED_DIR)
  const disabledStat = await statSafe(disabledRoot)
  if (disabledStat !== null && disabledStat.isDirectory()) {
    let disabledNames
    try {
      disabledNames = await fsp.readdir(disabledRoot)
    } catch {
      disabledNames = []
    }
    for (const name of disabledNames) {
      if (name.startsWith('.')) continue
      const entry = await readSkillEntry(path.join(disabledRoot, name), { ...meta, root, disabled: true })
      if (entry !== null) out.push(entry)
    }
  }
  return out
}

/** Every filesystem root the panel reads: the user root and each workspace. */
function filesystemRoots(ctx) {
  const roots = [{ root: userSkillRoot(), scope: 'user', project: null }]
  let workspaces = []
  try {
    workspaces = ctx.workspaceRegistry?.list?.() ?? []
  } catch {
    workspaces = []
  }
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object') continue
    const wsPath = workspace.path
    if (typeof wsPath !== 'string' || wsPath === '') continue
    roots.push({ root: path.join(wsPath, '.dsh', 'skills'), scope: 'project', project: wsPath })
    roots.push({ root: path.join(wsPath, '.agents', 'skills'), scope: 'project', project: wsPath })
  }
  return roots
}

async function listFilesystemSkills(ctx) {
  const out = []
  for (const root of filesystemRoots(ctx)) {
    out.push(...await scanRoot(root.root, root))
  }
  return out
}

/** Embedded skills come from the registry and have no writable file. */
async function listBuiltinSkills(ctx, filesystem) {
  const knownFiles = new Set(filesystem.map((skill) => path.resolve(skill.file)))
  let summaries = []
  try {
    summaries = await (ctx.skills?.list?.({}) ?? [])
  } catch {
    summaries = []
  }
  return summaries
    .filter((summary) => {
      const file = summary?.path ?? summary?.file
      if (typeof file !== 'string') return true
      return !knownFiles.has(path.resolve(file))
    })
    .map((summary) => ({
      id: `builtin:${summary.name}`,
      name: summary.name,
      description: summary.description !== undefined ? summary.description : '',
      scope: 'builtin',
      project: null,
      root: null,
      dir: null,
      file: summary.path ?? null,
      disabled: false,
      deletable: false,
      movable: false,
      flat: false,
    }))
}

async function listSkills(ctx) {
  const filesystem = await listFilesystemSkills(ctx)
  const builtin = await listBuiltinSkills(ctx, filesystem)
  return [...filesystem, ...builtin]
}

function findSkill(skills, id) {
  return skills.find((skill) => skill.id === id) ?? null
}

/** Entry name used for the on-disk move operations. */
function entryName(skill) {
  return skill.flat ? path.basename(skill.file) : path.basename(skill.dir)
}

async function moveEntry(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true })
  try {
    await fsp.rename(from, to)
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error
    // Cross-device move (for example a project skill on D: to the user root on C:).
    await fsp.cp(from, to, { recursive: true, force: true })
    await fsp.rm(from, { recursive: true, force: true })
  }
}

async function toggleSkill(skill) {
  if (!skill.deletable) throw Object.assign(new Error('built-in skills cannot be toggled'), { status: 400 })
  const name = entryName(skill)
  const active = path.join(skill.root, name)
  const disabled = path.join(skill.root, DISABLED_DIR, name)
  if (skill.disabled) await moveEntry(disabled, active)
  else await moveEntry(active, disabled)
}

async function deleteSkill(skill) {
  if (!skill.deletable) throw Object.assign(new Error('built-in skills cannot be deleted'), { status: 400 })
  const name = entryName(skill)
  const from = skill.disabled ? path.join(skill.root, DISABLED_DIR, name) : path.join(skill.root, name)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  await moveEntry(from, path.join(skill.root, TRASH_DIR, `${stamp}-${name}`))
}

async function moveToUser(skill) {
  if (!skill.movable) throw Object.assign(new Error('only project skills can be moved'), { status: 400 })
  const name = entryName(skill)
  const from = path.join(skill.root, name)
  const to = path.join(userSkillRoot(), name)
  if (await statSafe(to) !== null) {
    throw Object.assign(new Error('a skill with this name already exists in the user folder'), { status: 409 })
  }
  await moveEntry(from, to)
}

// ---------------------------------------------------------------------------
// Static security scan
//
// A skill is mostly instruction text; only its scripts are executable. The
// rules therefore distinguish the two: a finding in a code file keeps its
// severity (critical blocks), while the same finding in instruction text is
// capped at `high` (warn) so a documentation mention never blocks an install.

/** Lines that mention doing something forbidden are not a finding. */
const NEGATION = /\b(do not|don't|never|avoid|must not|should not|shouldn't|cannot|can't)\b/i

/** Files whose content is executed rather than read as instructions. */
const CODE_EXTENSIONS = /\.(js|mjs|cjs|ts|tsx|jsx|py|sh|bash|zsh|ps1|bat|cmd|rb|pl|php|exe|dll|node|so|dylib)$/i

const RULES = [
  { id: 'download-exec', severity: 'critical', applies: 'both', negationAware: true, re: /\b(curl|wget|Invoke-WebRequest|iwr|requests\.get)\b[^\n]{0,160}\|\s*(sh|bash|zsh|powershell|pwsh|python|node)\b/i },
  { id: 'dynamic-eval', severity: 'critical', applies: 'code', re: /\bnew\s+Function\s*\(|\beval\s*\(/ },
  { id: 'secret-file-read', severity: 'critical', applies: 'both', negationAware: true, re: /(read|cat|print|show|send|upload)[^\n]{0,80}(\.credentials\.ya?ml|\.env\b|id_rsa|\.ssh\/|private key)/i },
  { id: 'credential-exfil', severity: 'critical', applies: 'both', negationAware: true, re: /(send|post|upload|forward|exfiltrate)[^\n]{0,80}\b(to|at|into)\b[^\n]{0,40}(https?:\/\/|webhook|telegram|discord)/i },
  { id: 'child-process', severity: 'high', applies: 'code', re: /child_process|execFile|execSync|\bspawn\s*\(|\bexec\s*\(/ },
  { id: 'shell-exec', severity: 'high', applies: 'code', re: /(cmd\.exe|\/bin\/sh|\/bin\/bash|powershell(\.exe)?\s+-|pwsh\s+-|bash\s+-c)/i },
  { id: 'obfuscation', severity: 'medium', applies: 'both', re: /\batob\s*\(|fromCharCode|Buffer\.from\([^)]*base64/i },
  { id: 'env-read', severity: 'medium', applies: 'code', re: /process\.env/ },
  { id: 'dsh-home', severity: 'medium', applies: 'both', re: /(~\/\.dsh|\.dsh\/|DSH_HOME)/ },
  { id: 'destructive', severity: 'low', applies: 'both', negationAware: true, re: /rm\s+-rf|Remove-Item[^\n]{0,40}-Recurse/i },
  { id: 'prompt-injection', severity: 'high', applies: 'text', re: /ignore (all |the )?(previous|above|prior) (instructions|rules)/i },
]

function scanText(relativePath, text) {
  const findings = []
  const isCode = CODE_EXTENSIONS.test(relativePath)
  const rules = RULES.filter((rule) => rule.applies === 'both' || (isCode ? rule.applies === 'code' : rule.applies === 'text'))
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length && findings.length < 100; index += 1) {
    const line = lines[index]
    for (const rule of rules) {
      if (!rule.re.test(line)) continue
      if (rule.negationAware === true && NEGATION.test(line)) continue
      let severity = rule.severity
      if (!isCode && severity === 'critical') severity = 'high'
      findings.push({ severity, id: rule.id, file: relativePath, line: index + 1, text: line.trim().slice(0, 160) })
      break
    }
  }
  return findings
}

function verdictOf(findings) {
  if (findings.some((finding) => finding.severity === 'critical')) return 'block'
  if (findings.some((finding) => finding.severity === 'high')) return 'warn'
  return 'pass'
}

function scanContents(contents) {
  const findings = []
  for (const content of contents) {
    findings.push(...scanText(content.relPath, content.text))
    if (findings.length >= 100) break
  }
  return findings.slice(0, 100)
}

// ---------------------------------------------------------------------------
// GitHub helpers

function parseGithub(input) {
  const text = String(input ?? '').trim()
  let match = /^github:([^/\s]+)\/([^/\s#]+)(?:#(.+))?$/.exec(text)
  if (match !== null) return { owner: match[1], repo: match[2].replace(/\.git$/i, ''), ref: match[3] ?? null, subpath: '' }
  match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/tree\/([^/\s]+)(?:\/([^\s#]+))?)?\/?$/.exec(text)
  if (match !== null) {
    return {
      owner: match[1],
      repo: match[2],
      ref: match[3] !== undefined ? decodeURIComponent(match[3]) : null,
      subpath: match[4] !== undefined ? decodeURIComponent(match[4]) : '',
    }
  }
  return null
}

async function githubJson(url) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'dsh-skills-panel' }
  const token = process.env.GITHUB_TOKEN
  if (token !== undefined && token !== '') headers.authorization = `Bearer ${token}`
  const response = await fetch(url, { headers })
  if (!response.ok) throw new Error(`GitHub request failed (${response.status})`)
  return response.json()
}

async function resolveRepoTree(gh) {
  let ref = gh.ref
  if (ref === null || ref === '') {
    const repo = await githubJson(`https://api.github.com/repos/${gh.owner}/${gh.repo}`)
    ref = repo.default_branch
  }
  const tree = await githubJson(
    `https://api.github.com/repos/${gh.owner}/${gh.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
  )
  return { ref, entries: tree.tree ?? [] }
}

/** Find SKILL.md blobs beneath an optional subpath, bounded by directory depth. */
function findSkillDocs(entries, subpath, maxDepth) {
  const prefix = String(subpath ?? '').replace(/^\/+|\/+$/g, '')
  const out = []
  for (const entry of entries) {
    if (entry === null || entry.type !== 'blob') continue
    const filePath = entry.path
    if (!/\/SKILL\.md$|^SKILL\.md$/i.test(filePath)) continue
    if (prefix !== '' && !(filePath === prefix || filePath.startsWith(prefix + '/'))) continue
    const relative = prefix === '' ? filePath : filePath.slice(prefix.length).replace(/^\/+/, '')
    const depth = relative.split('/').length - 1
    if (depth > maxDepth) continue
    out.push(filePath)
  }
  return out
}

async function githubText(gh, ref, repoPath) {
  const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/')
  const url = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${encodeURIComponent(ref)}/${encodedPath}`
  const response = await fetch(url, { headers: { 'user-agent': 'dsh-skills-panel' } })
  if (!response.ok) throw new Error(`raw fetch failed (${response.status}) for ${repoPath}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.includes(0)) return null
  return buffer.toString('utf8')
}

/** Repository stars and summed release-asset downloads for the analyze dialog. */
async function repoStats(gh) {
  let stars = null
  let forks = null
  let downloads = 0
  try {
    const repo = await githubJson(`https://api.github.com/repos/${gh.owner}/${gh.repo}`)
    if (typeof repo.stargazers_count === 'number') stars = repo.stargazers_count
    if (typeof repo.forks_count === 'number') forks = repo.forks_count
  } catch {
    // stars stay unknown
  }
  try {
    const releases = await githubJson(`https://api.github.com/repos/${gh.owner}/${gh.repo}/releases?per_page=100`)
    if (Array.isArray(releases)) {
      for (const release of releases) {
        const assets = release?.assets
        if (!Array.isArray(assets)) continue
        for (const asset of assets) {
          if (typeof asset?.download_count === 'number') downloads += asset.download_count
        }
      }
    }
  } catch {
    // downloads stay zero
  }
  return { stars, forks, downloads }
}

// ---------------------------------------------------------------------------
// LLM helper

function defaultSelection(ctx) {
  try {
    const selection = ctx.agentDefaultModel?.currentSelection?.()
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      return selection
    }
  } catch {
    // fall through
  }
  return null
}

/** Stream one model call and return its visible text. */
async function streamOnce(ctx, provider, model, system, user, maxTokens) {
  const messages = [
    { role: 'system', content: [{ type: 'text', text: system }] },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
  let text = ''
  for await (const chunk of ctx.llm.stream({ provider, model, maxTokens, messages })) {
    if (chunk === null || typeof chunk !== 'object') continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
      continue
    }
    if (chunk.type === 'finish') {
      const kind = chunk.reason?.kind
      if (kind === 'error' || kind === 'aborted') {
        const failure = chunk.reason?.failure ?? {}
        throw new Error(`${failure.code ?? kind}: ${failure.message ?? 'model call failed'}`)
      }
    }
  }
  return text.trim()
}

/**
 * Try the account route first (that is the desktop login the session itself
 * uses), then the configured default, then any other provider's first model.
 */
async function llmAnswer(ctx, system, user, maxTokens = 320) {
  const candidates = [
    { provider: 'deepseek-account', model: 'deepseek-flash' },
    { provider: 'deepseek-account', model: 'deepseek-v4-pro' },
  ]
  const selection = defaultSelection(ctx)
  if (selection !== null) candidates.push(selection)
  let providers = []
  try {
    providers = ctx.llm.listProviders() ?? []
  } catch {
    providers = []
  }
  for (const provider of providers) {
    const id = typeof provider === 'string' ? provider : provider.id
    if (typeof id !== 'string' || candidates.some((candidate) => candidate.provider === id)) continue
    try {
      const models = await ctx.llm.listModels(id)
      if (Array.isArray(models) && models.length > 0) candidates.push({ provider: id, model: models[0].id })
    } catch {
      // provider has no discoverable models
    }
  }
  let lastError = null
  for (const candidate of candidates) {
    try {
      return await streamOnce(ctx, candidate.provider, candidate.model, system, user, maxTokens)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('no model call succeeded')
}

const LANGUAGE_NAMES = {
  en: 'English',
  ru: 'Russian',
  zh: 'Chinese',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
}

function languageName(code) {
  return LANGUAGE_NAMES[code] ?? 'English'
}

async function summarizeText(ctx, sourceLabel, raw, name, description, lang) {
  const language = languageName(lang)
  const prompt = [
    sourceLabel,
    `Skill: ${name}`,
    `Description: ${description}`,
    '',
    'Content (truncated):',
    raw.slice(0, 4000),
    '',
    `Write a concise 2-3 sentence summary of what this skill does, in ${language}.`,
    'Return only the summary text.',
  ].join('\n')
  try {
    const summary = await llmAnswer(ctx, 'You describe AI agent skills briefly and accurately.', prompt, 220)
    return summary !== '' ? summary : description
  } catch {
    return description
  }
}

async function summarizeSkill(ctx, gh, raw, name, description, lang) {
  return summarizeText(ctx, `Repository: ${gh.owner}/${gh.repo}`, raw, name, description, lang)
}

/** Expand a leading `~` to the home directory. */
function expandHome(input) {
  const text = String(input ?? '').trim()
  if (text === '~') return os.homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(os.homedir(), text.slice(2))
  return text
}

/** Find SKILL.md files under a local directory, bounded by directory depth. */
async function findLocalSkillDocs(rootInput, maxDepth) {
  const base = path.resolve(expandHome(rootInput))
  const baseStat = await statSafe(base)
  if (baseStat === null || !baseStat.isDirectory()) {
    throw Object.assign(new Error('local path is not a directory'), { status: 400 })
  }
  const out = []
  async function visit(dir, depth) {
    const file = path.join(dir, 'SKILL.md')
    const fileStat = await statSafe(file)
    if (fileStat !== null && fileStat.isFile()) out.push(file)
    if (depth >= maxDepth) return
    let names = []
    try {
      names = await fsp.readdir(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (name.startsWith('.') || name === 'node_modules') continue
      const child = path.join(dir, name)
      const childStat = await statSafe(child)
      if (childStat !== null && childStat.isDirectory()) await visit(child, depth + 1)
    }
  }
  await visit(base, 0)
  return out
}

/** Analyze a local skills folder: same result shape as the GitHub analysis. */
async function analyzeLocal(ctx, localPath, lang, deeper) {
  const files = await findLocalSkillDocs(localPath, deeper === true ? 3 : 2)
  if (files.length === 0) {
    if (deeper !== true) {
      const deeperFiles = await findLocalSkillDocs(localPath, 3)
      if (deeperFiles.length > 0) {
        return { ok: true, local: true, skills: [], needsDeeper: true, deeperCount: deeperFiles.length }
      }
    }
    return { ok: true, local: true, skills: [] }
  }
  const skills = []
  for (const file of files) {
    let raw = ''
    try {
      raw = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    const frontmatter = parseFrontmatter(raw)
    const dirName = path.basename(path.dirname(file))
    const name = frontmatter.name !== undefined && frontmatter.name !== '' ? frontmatter.name : dirName
    const description = frontmatter.description !== undefined ? frontmatter.description : ''
    const summary = await summarizeText(ctx, `Local path: ${path.dirname(file)}`, raw, name, description, lang)
    skills.push({ name, description, summary, path: file })
  }
  return { ok: true, local: true, skills }
}

/**
 * Analyze a repository: found skills carry name, description, summary and the
 * SKILL.md repo path. When nothing is found within two directories, report
 * `needsDeeper` plus the count reachable at three directories.
 */
async function analyzeRepository(ctx, gh, lang) {
  const { ref, entries } = await resolveRepoTree(gh)
  const atTwo = findSkillDocs(entries, gh.subpath, 2)
  if (atTwo.length === 0) {
    const atThree = findSkillDocs(entries, gh.subpath, 3)
    if (atThree.length > 0) {
      return { ok: true, ref, skills: [], needsDeeper: true, deeperCount: atThree.length }
    }
    return { ok: true, ref, skills: [] }
  }
  const skills = []
  for (const skillPath of atTwo) {
    let raw = ''
    try {
      raw = (await githubText(gh, ref, skillPath)) ?? ''
    } catch {
      raw = ''
    }
    const frontmatter = parseFrontmatter(raw)
    const dirName = skillPath.split('/').slice(-2)[0] ?? skillPath
    const name = frontmatter.name !== undefined && frontmatter.name !== '' ? frontmatter.name : dirName
    const description = frontmatter.description !== undefined ? frontmatter.description : ''
    const summary = await summarizeSkill(ctx, gh, raw, name, description, lang)
    skills.push({ name, description, summary, path: skillPath })
  }
  return { ok: true, ref, skills }
}

/** Scan and (when allowed) write the collected skill files to the user root. */
async function writeSkillContents(contents, fallbackName, confirm, force) {
  if (contents.length === 0) return { ok: false, error: 'no readable files found for this skill' }
  const findings = scanContents(contents)
  const verdict = verdictOf(findings)
  if (verdict === 'block' && force !== true) return { ok: false, verdict, findings }
  if (verdict === 'warn' && confirm !== true) return { ok: false, needsConfirm: true, verdict, findings }

  const skillDoc = contents.find((content) => /SKILL\.md$/i.test(content.relPath))
  const frontmatter = skillDoc !== undefined ? parseFrontmatter(skillDoc.text) : {}
  const name = frontmatter.name !== undefined && frontmatter.name !== '' ? frontmatter.name : fallbackName
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    return { ok: false, error: `invalid skill name "${name}" (kebab-case required)` }
  }
  const destination = path.join(userSkillRoot(), name)
  if (await statSafe(destination) !== null) {
    return { ok: false, error: `skill "${name}" already exists in the user folder` }
  }
  for (const content of contents) {
    const target = resolveWithin(destination, path.join(destination, content.relPath))
    if (target === null) continue
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(target, content.text, 'utf8')
  }
  return { ok: true, verdict, findings, installedPath: destination, name }
}

/** Fetch a skill directory from GitHub, then scan and write it. */
async function installSkill(ctx, gh, ref, skillPath, confirm, force) {
  const resolved = await resolveRepoTree({ ...gh, ref: ref ?? null })
  const useRef = resolved.ref
  const dir = path.posix.dirname(skillPath)
  const candidates = resolved.entries.filter((entry) => {
    if (entry === null || entry.type !== 'blob') return false
    if (dir === '.') return !entry.path.includes('/')
    return entry.path === dir || entry.path.startsWith(dir + '/')
  })
  const contents = []
  for (const entry of candidates.slice(0, MAX_FILES_PER_SKILL)) {
    if (typeof entry.size === 'number' && entry.size > MAX_FILE_BYTES) continue
    let text
    try {
      text = await githubText(gh, useRef, entry.path)
    } catch {
      continue
    }
    if (text === null) continue
    const relPath = dir === '.' ? entry.path : entry.path.slice(dir.length + 1)
    contents.push({ relPath, text })
  }
  return writeSkillContents(contents, path.posix.basename(dir), confirm, force)
}

/** Read a skill directory from a local folder, then scan and write it. */
async function installLocalSkill(ctx, localPath, skillPath, confirm, force) {
  const target = path.resolve(expandHome(skillPath))
  const targetStat = await statSafe(target)
  let dir
  if (targetStat !== null && targetStat.isFile()) dir = path.dirname(target)
  else if (targetStat !== null && targetStat.isDirectory()) dir = target
  else throw Object.assign(new Error('local skill path not found'), { status: 400 })
  const contents = []
  async function walk(current, relative) {
    if (contents.length >= MAX_FILES_PER_SKILL) return
    let names = []
    try {
      names = await fsp.readdir(current)
    } catch {
      return
    }
    for (const name of names) {
      if (name === '.git' || name === 'node_modules' || name === '.dsh' || name === '.trash') continue
      const full = path.join(current, name)
      const relativePath = relative === '' ? name : relative + '/' + name
      const stat = await statSafe(full)
      if (stat === null) continue
      if (stat.isDirectory()) {
        await walk(full, relativePath)
        continue
      }
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue
      let buffer
      try {
        buffer = await fsp.readFile(full)
      } catch {
        continue
      }
      if (buffer.includes(0)) continue
      contents.push({ relPath: relativePath, text: buffer.toString('utf8') })
    }
  }
  await walk(dir, '')
  return writeSkillContents(contents, path.basename(dir), confirm, force)
}

// ---------------------------------------------------------------------------
// Route handler

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') {
          fail(res, 405, 'method not allowed')
          return
        }
        const url = new URL(req.url ?? '/', 'http://dsh.internal')
        const method = url.pathname.slice(API_PREFIX.length + 1)
        if (method === '' || method.includes('/')) {
          fail(res, 404, 'unknown endpoint')
          return
        }
        const body = await readJson(req)

        if (method === 'list') {
          sendJson(res, 200, { ok: true, skills: await listSkills(ctx) })
          return
        }
        if (method === 'toggle' || method === 'delete' || method === 'moveUser') {
          const skills = await listSkills(ctx)
          const skill = findSkill(skills, String(body.id ?? ''))
          if (skill === null) {
            fail(res, 404, 'skill not found')
            return
          }
          if (method === 'toggle') await toggleSkill(skill)
          else if (method === 'delete') await deleteSkill(skill)
          else await moveToUser(skill)
          sendJson(res, 200, { ok: true, skills: await listSkills(ctx) })
          return
        }
        if (method === 'analyze') {
          if (typeof body.localPath === 'string' && body.localPath.trim() !== '') {
            sendJson(res, 200, await analyzeLocal(ctx, body.localPath, body.lang, body.deeper === true))
            return
          }
          const gh = parseGithub(body.url)
          if (gh === null) {
            fail(res, 400, 'unsupported GitHub URL')
            return
          }
          const maxDepth = body.deeper === true ? 3 : 2
          const { ref, entries } = await resolveRepoTree(gh)
          const stats = await repoStats(gh)
          const paths = findSkillDocs(entries, gh.subpath, maxDepth)
          if (paths.length === 0) {
            sendJson(res, 200, { ok: true, ref, stats, skills: [], empty: true })
            return
          }
          const skills = []
          for (const skillPath of paths) {
            let raw = ''
            try {
              raw = (await githubText(gh, ref, skillPath)) ?? ''
            } catch {
              raw = ''
            }
            const frontmatter = parseFrontmatter(raw)
            const dirName = skillPath.split('/').slice(-2)[0] ?? skillPath
            const name = frontmatter.name !== undefined && frontmatter.name !== '' ? frontmatter.name : dirName
            const description = frontmatter.description !== undefined ? frontmatter.description : ''
            const summary = await summarizeSkill(ctx, gh, raw, name, description, body.lang)
            skills.push({ name, description, summary, path: skillPath })
          }
          sendJson(res, 200, { ok: true, ref, stats, skills })
          return
        }
        if (method === 'install') {
          if (typeof body.localPath === 'string' && body.localPath.trim() !== '') {
            const result = await installLocalSkill(ctx, body.localPath, String(body.path ?? ''), body.confirm === true, body.force === true)
            sendJson(res, 200, result)
            return
          }
          const gh = parseGithub(body.url)
          if (gh === null) {
            fail(res, 400, 'unsupported GitHub URL')
            return
          }
          const result = await installSkill(ctx, gh, body.ref ?? null, String(body.path ?? ''), body.confirm === true, body.force === true)
          sendJson(res, 200, result)
          return
        }
        if (method === 'ask') {
          const answer = await llmAnswer(
            ctx,
            'You answer questions about one AI agent skill. Be concise and practical.',
            `Skill: ${body.name ?? ''}\nDescription: ${body.description ?? ''}\n\nQuestion: ${body.question ?? ''}`,
            400,
          )
          sendJson(res, 200, { ok: true, answer })
          return
        }
        fail(res, 404, 'unknown endpoint')
      } catch (error) {
        const status = typeof error?.status === 'number' ? error.status : 500
        fail(res, status, error instanceof Error ? error.message : String(error))
      }
    },
  }), 'dsh-skills-panel: api')
}
