import { expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { HUSH_MARK, HUSH_TRAY_ICON, HUSH_TRAY_ICONS } from '../src/brand'
import { nativeArtifactSha256 } from '../scripts/native-artifact'

it('invalidates live evidence when resources change without changing the executable', () => {
  const bundle = mkdtempSync(join(tmpdir(), 'hush-artifact-test-'))
  try {
    mkdirSync(join(bundle, 'Contents/MacOS'), { recursive: true })
    mkdirSync(join(bundle, 'Contents/Resources'))
    writeFileSync(join(bundle, 'Contents/MacOS/Hush'), 'unchanged runtime')
    const resource = join(bundle, 'Contents/Resources/index.html')
    writeFileSync(resource, 'first application')
    const first = nativeArtifactSha256(bundle)
    expect(nativeArtifactSha256(bundle)).toBe(first)
    writeFileSync(resource, 'changed application')
    expect(nativeArtifactSha256(bundle)).not.toBe(first)
    writeFileSync(resource, 'first application')
    expect(nativeArtifactSha256(bundle)).toBe(first)
  }
  finally {
    rmSync(bundle, { recursive: true, force: true })
  }
})

it('ships crisp 64×64 square tray template PNGs matching assets and a valid vector brand mark', () => {
  expect(HUSH_MARK).toContain('<svg ')
  expect(HUSH_MARK).toContain('<path ')
  expect(HUSH_TRAY_ICON).toBe(HUSH_TRAY_ICONS.idle)

  const root = resolve(import.meta.dir, '..')
  const assetFiles = {
    idle: 'assets/hush-tray.png',
    sharing: 'assets/hush-tray-sharing.png',
    active: 'assets/hush-tray-active.png',
  } as const

  for (const [key, rel] of Object.entries(assetFiles) as Array<[keyof typeof assetFiles, string]>) {
    const uri = HUSH_TRAY_ICONS[key]
    expect(uri.startsWith('data:image/png;base64,')).toBe(true)
    const bytes = Buffer.from(uri.slice('data:image/png;base64,'.length), 'base64')
    // Verify PNG magic signature and IHDR 64×64 square dimensions.
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    expect(bytes.readUInt32BE(16)).toBe(64)
    expect(bytes.readUInt32BE(20)).toBe(64)
    expect(bytes.equals(readFileSync(join(root, rel)))).toBe(true)
  }
})
