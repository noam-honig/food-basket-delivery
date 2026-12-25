import 'jasmine'
import {
  generateHash,
  hashNeedsUpgrade,
  verifyHash
} from './app/server/password-hash'

describe('password hash', () => {
  it('verifies new hashes', async () => {
    const hash = await generateHash('סיסמה123')
    expect(await verifyHash('סיסמה123', hash)).toBe(true)
    expect(await verifyHash('סיסמה124', hash)).toBe(false)
    expect(hashNeedsUpgrade(hash)).toBe(false)
    expect(await generateHash('סיסמה123')).not.toBe(hash)
  })
  it('verifies hashes created by the old password-hash package', async () => {
    for (const hash of OLD_HASHES) {
      expect(await verifyHash('abc123', hash)).toBe(true)
      expect(await verifyHash('abc124', hash)).toBe(false)
      expect(hashNeedsUpgrade(hash)).toBe(true)
    }
  })
  it('rejects missing or invalid values', async () => {
    const hash = await generateHash('abc123')
    for (const p of [undefined, null, '', { a: 1 }] as any[])
      expect(await verifyHash(p, hash)).toBe(false)
    for (const h of [
      undefined,
      null,
      '',
      'abc123',
      'a$b$c$d',
      'scrypt$1$1$1',
      'scrypt$x$8$3$aa$bb'
    ] as any[])
      expect(await verifyHash('abc123', h)).toBe(false)
  })
})

//sha1 (the default), sha256 with 3 iterations, and the older format without iterations
const OLD_HASHES = [
  'sha1$f56b70a2$1$67d63c5e90323f2bf581c8e23eb42d89f23c9f2a',
  'sha256$284a385e$3$013ee55f6beb927839bf5758d03ed85a08a227237a2b1861d5263078f5f94d90',
  'sha1$f56b70a2$67d63c5e90323f2bf581c8e23eb42d89f23c9f2a'
]
