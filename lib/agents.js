import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { dump as dumpYaml, loadAll as parseYamlAll } from 'js-yaml'

// Gloss-provided universal agents. Extend this array as built-ins are added.
export const BUILT_IN_AGENTS = []

export const GLOBAL_DIR = path.join(os.homedir(), '.gloss')

// Walk up from startDir to find the nearest ancestor that has an agent registry
// file (.gloss/agents.yml or .gloss/agents.json). Falls back to startDir if
// none is found. This intentionally skips .gloss/ directories that only contain
// session history (no agent files), so reviewing a file in a subdirectory
// correctly finds the project-level registry in the parent.
export async function findProjectRoot(startDir) {
  let dir = path.resolve(startDir)
  while (true) {
    const hasAgents =
      await fs.access(path.join(dir, '.gloss', 'agents.yml')).then(() => true, () => false) ||
      await fs.access(path.join(dir, '.gloss', 'agents.json')).then(() => true, () => false)
    if (hasAgents) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return path.resolve(startDir) // filesystem root
    dir = parent
  }
}

// Read a single registry file. Returns the agent array, [] on parse error,
// or null if the file does not exist (so callers can fall through to JSON).
async function tryRead(filePath) {
  const text = await fs.readFile(filePath, 'utf8').catch(() => null)
  if (text === null) return null  // file doesn't exist — caller falls through to .json
  try {
    let parsed
    if (path.extname(filePath) === '.json') {
      parsed = JSON.parse(text)
    } else {
      // loadAll tolerates empty and comment-only YAML without throwing
      const docs = []
      parseYamlAll(text, (d) => docs.push(d))
      parsed = docs[0] ?? null
    }
    if (parsed === null || parsed === undefined) return []
    return Array.isArray(parsed) ? parsed : (parsed?.agents ?? [])
  } catch (e) {
    console.warn(`[gloss] Could not parse agent registry at ${filePath}:`, e.message)
    return []
  }
}

// Try <dir>/<base>.yml, then <dir>/<base>.json; return [] if neither exists.
async function readTier(dir, base) {
  return (
    (await tryRead(path.join(dir, `${base}.yml`))) ??
    (await tryRead(path.join(dir, `${base}.json`))) ??
    []
  )
}

// Load and merge all four registry tiers:
//   built-ins → ~/.gloss/agents.yml → .gloss/agents.yml → .gloss/agents.local.yml
// Later tiers win on ID collision — local always takes precedence.
export async function loadAgents(projectRoot) {
  const global_ = await readTier(GLOBAL_DIR, 'agents')
  const tracked = await readTier(path.join(projectRoot, '.gloss'), 'agents')
  const local = await readTier(path.join(projectRoot, '.gloss'), 'agents.local')
  const merged = new Map()
  for (const a of [...BUILT_IN_AGENTS, ...global_, ...tracked, ...local])
    merged.set(a.id, a)
  return [...merged.values()]
}

// Load a single tier for mutation (used by register/unregister).
export async function loadGlobalRegistry() {
  return readTier(GLOBAL_DIR, 'agents')
}

export async function loadProjectRegistry(projectRoot, local = false) {
  return readTier(path.join(projectRoot, '.gloss'), local ? 'agents.local' : 'agents')
}

// Write a full agent list back to the specified registry file.
export async function writeGlobalRegistry(agents) {
  await fs.mkdir(GLOBAL_DIR, { recursive: true })
  await fs.writeFile(path.join(GLOBAL_DIR, 'agents.yml'), dumpYaml(agents), 'utf8')
}

export async function writeProjectRegistry(projectRoot, agents, local = false) {
  const dir = path.join(projectRoot, '.gloss')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(
    path.join(dir, local ? 'agents.local.yml' : 'agents.yml'),
    dumpYaml(agents),
    'utf8',
  )
}
