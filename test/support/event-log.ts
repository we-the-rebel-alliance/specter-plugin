// Unit and conformance tests write and read events, so point the default log at this run's scratch root instead of a
// developer's own data directory. Each worker gets its own root, and the root goes when its tests finish.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll } from "vitest"

const root = mkdtempSync(join(tmpdir(), "specter-plugin-events-"))
process.env["XDG_DATA_HOME"] = root

afterAll(() => rmSync(root, { recursive: true, force: true }))
