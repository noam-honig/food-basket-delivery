const MINUTE = 60 * 1000
export const LOGIN_CODE_VALID_FOR = 5 * MINUTE
export const MAX_WRONG_ATTEMPTS = 5
export const MAX_CODES_PER_HOUR = 5
export const RESEND_DELAY = 30 * 1000
export const MAX_WRONG_PASSWORDS = 10
export const WRONG_PASSWORDS_PERIOD = 20 * MINUTE

/**
 * One time login codes, kept in memory.
 * Each code can be guessed a few times only, and only a few codes can be sent per hour -
 * without the second limit an attacker could keep asking for new codes and keep guessing.
 */
export class LoginCodes {
  private codes = new Map<
    string,
    { code: string; expire: number; wrongAttempts: number }
  >()
  private sent = new Map<string, number[]>()
  constructor(private now = () => Date.now()) {}

  create(userId: string): { code?: string; tooManyCodes?: boolean } {
    const now = this.now()
    const sent = (this.sent.get(userId) ?? []).filter(
      (time) => time > now - 60 * MINUTE
    )
    //a double click should not send two messages
    if (this.getValid(userId) && sent[sent.length - 1] > now - RESEND_DELAY)
      return {}
    if (sent.length >= MAX_CODES_PER_HOUR) return { tooManyCodes: true }
    this.sent.set(userId, [...sent, now])
    const code = randomSixDigits()
    this.codes.set(userId, {
      code,
      expire: now + LOGIN_CODE_VALID_FOR,
      wrongAttempts: 0
    })
    return { code }
  }

  verify(userId: string, code: string): 'ok' | 'wrong' | 'expired' {
    const valid = this.getValid(userId)
    if (!valid) return 'expired'
    if (typeof code === 'string' && code.trim() === valid.code) return 'ok'
    valid.wrongAttempts++
    return this.getValid(userId) ? 'wrong' : 'expired'
  }

  /** call after a successful sign in, a code can only be used once */
  clear(userId: string) {
    this.codes.delete(userId)
    this.sent.delete(userId)
  }

  private getValid(userId: string) {
    const r = this.codes.get(userId)
    if (r && r.expire > this.now() && r.wrongAttempts < MAX_WRONG_ATTEMPTS)
      return r
    return undefined
  }
}

/** Limits the number of wrong passwords per user, kept in memory. */
export class PasswordAttempts {
  private attempts = new Map<string, number[]>()
  constructor(private now = () => Date.now()) {}

  /** call before verifying a password, so that parallel requests are also counted */
  tryStart(userId: string) {
    const now = this.now()
    const attempts = (this.attempts.get(userId) ?? []).filter(
      (time) => time > now - WRONG_PASSWORDS_PERIOD
    )
    if (attempts.length >= MAX_WRONG_PASSWORDS) return false
    this.attempts.set(userId, [...attempts, now])
    return true
  }
  /** call when the password was correct */
  clear(userId: string) {
    this.attempts.delete(userId)
  }
}

export const loginCodes = new LoginCodes()
export const passwordAttempts = new PasswordAttempts()

export function clearSignInLimits(userId: string) {
  loginCodes.clear(userId)
  passwordAttempts.clear(userId)
}

function randomSixDigits() {
  const [random] = crypto.getRandomValues(new Uint32Array(1))
  return (100000 + (random % 900000)).toString()
}
