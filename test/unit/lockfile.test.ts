// GHSA-ghv9-86vm-4v8m (CVE-2026-137199) covers cross-spawn from 7.0.0 up to, but not including, 7.1.0: a batch file it
// runs on Windows can inject a command. The copy here arrives through @opencode/util, which pins 7.0.6 exactly, so
// package.json overrides every copy to 7.1.2. This reads the lockfile npm installs from, so a lock that slips back
// below 7.1.2 fails here.
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"

const LOCK = new URL("../../package-lock.json", import.meta.url)
/** The release the repository holds every copy to: cross-spawn 7.1.2, the newest 7.x. */
const FLOOR = [7, 1, 2] as const

/** One package the lockfile records, as much of it as this test reads. */
interface LockedPackage {
  readonly version?: string
}

/** The parts of a lockfile this test reads. */
interface Lockfile {
  readonly packages?: Readonly<Record<string, LockedPackage>>
}

/** A version's major, minor and patch, so that 7.10.0 sorts above 7.9.0. */
function numbered(version: string): readonly [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = version.split("-")[0]?.split(".").map(Number) ?? []
  return [major, minor, patch]
}

/** Whether a version sorts below the floor. */
function belowTheFloor(version: string): boolean {
  const found = numbered(version)
  for (const [at, want] of FLOOR.entries()) {
    const have = found[at] ?? 0
    if (have !== want) return have < want
  }
  return false
}

describe("the lockfile", () => {
  test("resolves every cross-spawn at 7.1.2 or later, past GHSA-ghv9-86vm-4v8m", () => {
    const lock = JSON.parse(readFileSync(LOCK, "utf8")) as Lockfile
    const found = Object.entries(lock.packages ?? {})
      .filter(([path]) => /(^|\/)node_modules\/cross-spawn$/u.test(path))
      .map(([path, entry]) => ({ path, version: entry.version ?? "" }))
    expect(found.length, "the lockfile resolves no cross-spawn").toBeGreaterThan(0)
    for (const { path, version } of found) expect(belowTheFloor(version), `${path} resolves cross-spawn ${version}`).toBe(false)
  })
})
