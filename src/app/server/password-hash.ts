import {
  createHmac,
  randomBytes,
  scrypt,
  ScryptOptions,
  timingSafeEqual
} from 'crypto'

const PREFIX = 'scrypt'
const N = 32768
const r = 8
const p = 3
const KEY_LENGTH = 32

function derive(password: string, salt: Buffer, options: ScryptOptions) {
  return new Promise<Buffer>((res, rej) =>
    scrypt(
      password,
      salt,
      KEY_LENGTH,
      { ...options, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? rej(err) : res(key))
    )
  )
}
function same(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b)
}

/** format: scrypt$N$r$p$salt$hash */
export async function generateHash(password: string) {
  if (typeof password !== 'string') throw new Error('Invalid password')
  const salt = randomBytes(16)
  const key = await derive(password, salt, { N, r, p })
  return [
    PREFIX,
    N,
    r,
    p,
    salt.toString('base64'),
    key.toString('base64')
  ].join('$')
}

export async function verifyHash(password: string, hash: string) {
  if (typeof password !== 'string' || !password || !hash) return false
  const parts = hash.split('$')
  if (parts[0] !== PREFIX) return verifyLegacyHash(password, parts)
  if (parts.length !== 6) return false
  try {
    const key = await derive(password, Buffer.from(parts[4], 'base64'), {
      N: +parts[1],
      r: +parts[2],
      p: +parts[3]
    })
    return same(key, Buffer.from(parts[5], 'base64'))
  } catch {
    return false
  }
}

export function hashNeedsUpgrade(hash: string) {
  return !!hash && !hash.startsWith([PREFIX, N, r, p, ''].join('$'))
}

/** hashes that were created by the `password-hash` npm package: algorithm$salt$iterations$hash, or algorithm$salt$hash */
function verifyLegacyHash(password: string, parts: string[]) {
  if (parts.length === 3) parts = [parts[0], parts[1], '1', parts[2]]
  if (parts.length !== 4) return false
  const [algorithm, salt, iterations, expected] = parts
  try {
    let hash = password
    for (let i = 0; i < (+iterations || 1); i++)
      hash = createHmac(algorithm, salt).update(hash).digest('hex')
    return same(Buffer.from(hash), Buffer.from(expected))
  } catch {
    return false
  }
}
