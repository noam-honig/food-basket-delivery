import { InMemoryDataProvider, remult } from 'remult'
import { actionInfo } from 'remult/internals'
import { SendSmsUtils } from '../asign-family/send-sms-action'
import { Families } from '../families/families'
import { FamilyDeliveries } from '../families/FamilyDeliveries'
import { FamilyStatus } from '../families/FamilyStatus'
import { Helpers } from '../helpers/helpers'
import { HelpersController } from '../helpers/helpers.controller'
import { evil, initConfig, InitContext } from '../helpers/init-context'
import { HelperCommunicationHistory } from '../in-route-follow-up/in-route-helpers'
import { Callers } from '../manage-callers/callers'
import { ApplicationSettings } from '../manage/ApplicationSettings'
import { Phone } from '../model-shared/phone'
import { AuthServiceController, loginArgs } from './auth-service.controller'
import {
  LOGIN_CODE_VALID_FOR,
  LoginCodes,
  MAX_CODES_PER_HOUR,
  MAX_WRONG_ATTEMPTS,
  MAX_WRONG_PASSWORDS,
  PasswordAttempts,
  RESEND_DELAY,
  WRONG_PASSWORDS_PERIOD
} from './login-codes'
import { Roles } from './roles'

//the server code reads environment variables, the tests run in a browser
;(globalThis as any).process ??= { env: {} }

const other = (code: string) => (code === '111111' ? '222222' : '111111')

describe('login codes', () => {
  let time = 0
  let codes: LoginCodes
  beforeEach(() => {
    time = 1_000_000_000
    codes = new LoginCodes(() => time)
  })
  it('accepts the right code until it is cleared', () => {
    const { code } = codes.create('a')
    expect(code).toMatch(/^\d{6}$/)
    expect(codes.verify('b', code)).toBe('expired')
    expect(codes.verify('a', other(code))).toBe('wrong')
    expect(codes.verify('a', ` ${code} `)).toBe('ok')
    expect(codes.verify('a', code)).toBe('ok')
    codes.clear('a')
    expect(codes.verify('a', code)).toBe('expired')
  })
  it('expires', () => {
    const { code } = codes.create('a')
    time += LOGIN_CODE_VALID_FOR
    expect(codes.verify('a', code)).toBe('expired')
  })
  it('stops accepting a code after too many wrong attempts', () => {
    const { code } = codes.create('a')
    for (let i = 1; i < MAX_WRONG_ATTEMPTS; i++)
      expect(codes.verify('a', { $ne: '' } as any)).toBe('wrong')
    expect(codes.verify('a', other(code))).toBe('expired')
    expect(codes.verify('a', code)).toBe('expired')
  })
  it('limits the number of codes sent', () => {
    expect(codes.create('a').code).toBeTruthy()
    expect(codes.create('a')).toEqual({})
    for (let i = 1; i < MAX_CODES_PER_HOUR; i++) {
      time += RESEND_DELAY
      expect(codes.create('a').code).toBeTruthy()
    }
    time += RESEND_DELAY
    expect(codes.create('a')).toEqual({ tooManyCodes: true })
    expect(codes.create('b').code).toBeTruthy()
    time += 60 * 60 * 1000
    expect(codes.create('a').code).toBeTruthy()
  })
})

describe('password attempts', () => {
  it('blocks after too many attempts, until the period passes', () => {
    let time = 1_000_000_000
    const attempts = new PasswordAttempts(() => time)
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++)
      expect(attempts.tryStart('a')).toBe(true)
    expect(attempts.tryStart('a')).toBe(false)
    expect(attempts.tryStart('b')).toBe(true)
    time += WRONG_PASSWORDS_PERIOD - 1
    expect(attempts.tryStart('a')).toBe(false)
    time += 1
    expect(attempts.tryStart('a')).toBe(true)
    attempts.clear('a')
    for (let i = 0; i < MAX_WRONG_PASSWORDS; i++)
      expect(attempts.tryStart('a')).toBe(true)
  })
})

describe('login with codes', () => {
  const PHONE = '0501234567'
  let sent: { message: string; info: any }[]
  let settings: ApplicationSettings
  const original = {
    sendSms: SendSmsUtils.prototype.sendSms,
    generateHash: Helpers.generateHash,
    verifyHash: Helpers.verifyHash,
    signJwt: AuthServiceController.signJwt,
    user: remult.user,
    provider: remult.dataProvider,
    runningOnServer: actionInfo.runningOnServer
  }
  afterEach(() => {
    SendSmsUtils.prototype.sendSms = original.sendSms
    Helpers.generateHash = original.generateHash
    Helpers.verifyHash = original.verifyHash
    AuthServiceController.signJwt = original.signJwt
    remult.user = original.user
    remult.dataProvider = original.provider
    actionInfo.runningOnServer = original.runningOnServer
  })
  const setup = async (values: Partial<Helpers>) => {
    sent = []
    initConfig.disableForTesting = true
    actionInfo.runningOnServer = true
    SendSmsUtils.prototype.sendSms = async (_, message, __, info) => {
      sent.push({ message, info })
      return 'ok'
    }
    Helpers.generateHash = async (x) => 'hash:' + x
    Helpers.verifyHash = async (x, hash) => hash === 'hash:' + x
    AuthServiceController.signJwt = async (x) => JSON.stringify(x)
    remult.dataProvider = new InMemoryDataProvider()
    remult.user = undefined
    remult.context.getSite = () => ''
    await InitContext(remult)
    settings = new ApplicationSettings()
    settings.organisationName = 'org'
    remult.context.getSettings = async () => settings
    const h = remult.repo(Helpers).create({
      name: 'h',
      phone: new Phone(PHONE),
      realStoredPassword: '',
      ...values
    })
    h._disableOnSavingRow = true
    remult.user = { id: 'seed', name: 'seed', roles: [Roles.admin] } as any
    await h.save()
    remult.user = undefined
  }
  const login = (args: Partial<loginArgs> = {}) => {
    remult.user = undefined
    return AuthServiceController.login({
      phone: PHONE,
      password: '',
      newPassword: '',
      otp: '',
      EULASigned: false,
      ...args
    })
  }
  const lastCode = () => sent[sent.length - 1].info.hideInHistory as string
  const helper = () => remult.repo(Helpers).findFirst()

  for (const role of [
    'admin',
    'distCenterAdmin',
    'familyAdmin',
    'isIndependent'
  ] as const)
    it(role + ' needs a code to set the first password', async () => {
      await setup({ [role]: true })
      const attempt = await login({ newPassword: 'attacker' })
      expect(attempt.requireToSetOtp).toBe(true)
      expect(attempt.authToken).toBeUndefined()
      const otp = lastCode()
      expect(sent.length).toBe(1)
      expect(sent[0].message).toContain(otp)

      const wrong = await login({ newPassword: 'attacker', otp: other(otp) })
      expect(wrong.requireToSetOtp).toBe(true)
      expect(wrong.requiredToSetPasswordReason).toBe(
        settings.lang.loginCodeWrong
      )
      expect((await helper()).realStoredPassword).toBe('')

      expect((await login({ otp })).requiredToSetPassword).toBe(true)
      expect((await login({ otp, newPassword: 'mine' })).authToken).toBeTruthy()
      expect((await helper()).realStoredPassword).toBe('hash:mine')

      expect((await login()).needPasswordToLogin).toBe(true)
      expect((await login({ password: 'mine' })).authToken).toBeTruthy()
      expect(sent.length).toBe(1)
    })
  it('a volunteer still signs in without a code', async () => {
    await setup({})
    expect((await login()).authToken).toBeTruthy()
    expect(sent.length).toBe(0)
  })
  it('code only sign in blocks guessing and uses each code once', async () => {
    await setup({ admin: true })
    settings.enableOtp = true
    await login()
    const otp = lastCode()
    expect((await login({ otp })).authToken).toBeTruthy()
    expect((await login({ otp })).authToken).toBeUndefined()

    await login()
    const second = lastCode()
    for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++)
      expect((await login({ otp: other(second) })).authToken).toBeUndefined()
    const blocked = await login({ otp: second })
    expect(blocked.authToken).toBeUndefined()
    expect(blocked.requiredToSetPasswordReason).toBe(
      settings.lang.loginCodeExpired
    )
  })
  it('an old volunteer session gets nothing from a promotion', async () => {
    await setup({ admin: true })
    const h = await helper()
    remult.user = { id: h.id, name: 'h', roles: ['org:'] } as any
    expect(await AuthServiceController.renewToken()).toBeUndefined()
    for (const values of [
      { admin: true },
      { distCenterAdmin: true },
      { isIndependent: true }
    ]) {
      await setup(values)
      const h = await helper()
      remult.user = { id: h.id, name: 'h', roles: ['org:'] } as any
      h.password = 'attacker'
      let error: any
      await h.save().catch((err) => (error = err))
      expect(error).toBeTruthy()
      expect((await helper()).realStoredPassword).toBe('')
    }
  })
  it('an admin session is still renewed', async () => {
    await setup({ admin: true, realStoredPassword: 'hash:mine' })
    const { authToken } = await login({ password: 'mine' })
    remult.user = JSON.parse(authToken)
    expect(remult.user.roles).toContain(Roles.admin)
    expect(await AuthServiceController.renewToken()).toBeTruthy()
  })
  const asAdmin = () =>
    (remult.user = { id: 'boss', name: 'boss', roles: [Roles.admin] } as any)

  it('wrong passwords are blocked, also in parallel, until an admin unlocks', async () => {
    await setup({ admin: true, realStoredPassword: 'hash:mine' })
    const { id } = await helper()
    let verified = 0
    Helpers.verifyHash = async (x, hash) => {
      verified++
      return hash === 'hash:' + x
    }
    await Promise.all(
      Array.from({ length: 30 }, () => login({ password: 'wrong' }))
    )
    expect(verified).toBe(MAX_WRONG_PASSWORDS)
    const blocked = await login({ password: 'mine' })
    expect(blocked.authToken).toBeUndefined()
    expect(blocked.requiredToSetPasswordReason).toBe(
      settings.lang.tooManyWrongPasswords
    )
    asAdmin()
    await HelpersController.unlockSignIn(id)
    expect((await login({ password: 'mine' })).authToken).toBeTruthy()
  })
  it('an admin can unlock a user that ran out of codes', async () => {
    await setup({ admin: true })
    settings.enableOtp = true
    const { id } = await helper()
    await login()
    for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++)
      await login({ otp: other(lastCode()) })
    for (let i = 1; i < MAX_CODES_PER_HOUR; i++) {
      await login()
      for (let j = 0; j < MAX_WRONG_ATTEMPTS; j++)
        await login({ otp: other(lastCode()) })
    }
    expect((await login()).requiredToSetPasswordReason).toBe(
      settings.lang.loginCodeTooManyCodes
    )
    expect(sent.length).toBe(MAX_CODES_PER_HOUR)
    asAdmin()
    await HelpersController.unlockSignIn(id)
    await login()
    expect((await login({ otp: lastCode() })).authToken).toBeTruthy()
  })
  for (const role of [
    'admin',
    'distCenterAdmin',
    'familyAdmin',
    'isIndependent'
  ] as const)
    it('promotion to ' + role + ' deletes the old password', async () => {
      await setup({ realStoredPassword: 'hash:attacker' })
      asAdmin()
      let h = await helper()
      h.name = 'other name'
      await h.save()
      expect((await helper()).realStoredPassword).toBe('hash:attacker')
      h = await helper()
      h[role] = true
      await h.save()
      expect((await helper()).realStoredPassword).toBe('')
      const r = await login({ password: 'attacker' })
      expect(r.authToken).toBeUndefined()
      expect(r.requireToSetOtp).toBe(true)
    })
  it('keeps a password set by the admin, and one of a user that already needed it', async () => {
    await setup({ realStoredPassword: 'hash:attacker' })
    asAdmin()
    let h = await helper()
    h.admin = true
    h.password = 'byAdmin'
    await h.save()
    expect((await helper()).realStoredPassword).toBe('hash:byAdmin')
    h = await helper()
    h.distCenterAdmin = true
    await h.save()
    expect((await helper()).realStoredPassword).toBe('hash:byAdmin')
  })
  it('a session from before a promotion cannot change the phone', async () => {
    const changePhone = async (roles: string[]) => {
      const h = await helper()
      remult.user = { id: h.id, name: 'h', roles } as any
      h.phone = new Phone('0509999999')
      let error: any
      await h.save().catch((err) => (error = err))
      return !error
    }
    await setup({ admin: true })
    expect(await changePhone([])).toBe(false)
    expect((await helper()).phone.thePhone).toBe(PHONE)
    expect(await changePhone([Roles.admin])).toBe(true)
    await setup({ distCenterAdmin: true })
    expect(await changePhone([])).toBe(false)
    await setup({})
    expect(await changePhone([])).toBe(true)
  })
  it('the browser asks to confirm the phone before a promotion', async () => {
    await setup({})
    asAdmin()
    const { YesNoPromise } = evil
    const questions: string[] = []
    try {
      actionInfo.runningOnServer = false
      //as in the browser, where the data provider is the api
      ;(remult.dataProvider as any).isProxy = true
      for (const answer of [false, true]) {
        evil.YesNoPromise = async (question) => {
          questions.push(question)
          return answer
        }
        const h = await helper()
        h.admin = true
        let error: any
        await h.save().catch((err) => (error = err))
        expect(!error).toBe(answer)
        expect(!!(await helper()).admin).toBe(answer)
      }
    } finally {
      evil.YesNoPromise = YesNoPromise
    }
    expect(questions.length).toBe(2)
  })
  it('the browser asks about active deliveries of a family that is no longer active', async () => {
    const { YesNoPromise } = evil
    let questions = 0
    try {
      for (const { status, answer, asked, left } of [
        { status: FamilyStatus.Frozen, answer: true, asked: 1, left: 1 },
        { status: FamilyStatus.Frozen, answer: false, asked: 1, left: 2 },
        { status: FamilyStatus.Active, answer: true, asked: 0, left: 2 }
      ]) {
        await setup({})
        asAdmin()
        remult.dataProvider = new InMemoryDataProvider()
        const mem = remult.dataProvider as InMemoryDataProvider
        mem.rows[remult.repo(Families).metadata.key] = [
          { id: 'f1', name: 'f1', status: 0 }
        ]
        mem.rows[remult.repo(FamilyDeliveries).metadata.key] = [
          { id: 'd1', family: 'f1', deliverStatus: 0, archive: false },
          { id: 'd2', family: 'other', deliverStatus: 0, archive: false }
        ]
        actionInfo.runningOnServer = false
        ;(mem as any).isProxy = true
        questions = 0
        evil.YesNoPromise = async () => {
          questions++
          return answer
        }
        const f = await remult.repo(Families).findId('f1')
        f.name = 'new name'
        f.status = status
        await f.save()
        expect(questions).toBe(asked)
        expect(
          mem.rows[remult.repo(FamilyDeliveries).metadata.key].length
        ).toBe(left)

        const created = remult.repo(Families).create({ name: 'new family' })
        created.status = FamilyStatus.Frozen
        await created._.validate()
        expect(questions).toBe(asked)
      }
    } finally {
      evil.YesNoPromise = YesNoPromise
    }
  })
  it('the callers screen uses the same promotion rules', () => {
    const { options } = remult.repo(Callers).metadata
    expect(options.validation).toBe(
      remult.repo(Helpers).metadata.options.validation as any
    )
    expect(options.saving).toBe(
      remult.repo(Helpers).metadata.options.saving as any
    )
  })
  it('hides the code in the sms history', async () => {
    await setup({ admin: true })
    SendSmsUtils.prototype.sendSms = original.sendSms
    const { fetch } = globalThis
    const bodies: string[] = []
    try {
      const getAsync = ApplicationSettings.getAsync
      ApplicationSettings.getAsync = async () => settings
      globalThis.fetch = (async (_: any, { body }: any) => {
        bodies.push(body.toString())
        return { text: async () => 'sent' }
      }) as any
      await new SendSmsUtils().sendSms(
        PHONE,
        'code 123456 #123456',
        undefined,
        {
          hideInHistory: '123456'
        }
      )
      ApplicationSettings.getAsync = getAsync
    } finally {
      globalThis.fetch = fetch
    }
    expect(bodies[0]).toContain('code 123456 #123456')
    const history = await remult.repo(HelperCommunicationHistory).find()
    expect(history.map((x) => x.message)).toEqual(['code *** #***'])
  })
})
