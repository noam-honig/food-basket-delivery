import { extractError } from '../select-popup/extractError'
import { Helpers } from '../helpers/helpers'
import { Allow, BackendMethod, remult, UserInfo } from 'remult'
import { LoginResponse } from './login-response'
import { Roles } from './roles'
import { Sites } from '../sites/sites'
import { ApplicationSettings, getSettings } from '../manage/ApplicationSettings'
import { Phone } from '../model-shared/phone'
import { SendSmsUtils } from '../asign-family/send-sms-action'
import { loginCodes, passwordAttempts } from './login-codes'

/** returns undefined when the user entered a valid code, otherwise the result to return to the user */
async function requireLoginCode(
  h: Helpers,
  otp: string,
  settings: ApplicationSettings
): Promise<loginResult> {
  if (otp) {
    const result = loginCodes.verify(h.id, otp)
    if (result === 'ok') return undefined
    return {
      requireToSetOtp: true,
      requiredToSetPasswordReason:
        result === 'wrong'
          ? settings.lang.loginCodeWrong
          : settings.lang.loginCodeExpired
    }
  }
  const { code, tooManyCodes } = loginCodes.create(h.id)
  if (tooManyCodes)
    return {
      requireToSetOtp: true,
      requiredToSetPasswordReason: settings.lang.loginCodeTooManyCodes
    }
  if (code) {
    if (process.env.DEV_MODE) console.log({ otp: code })
    const message = settings.lang.loginCodeSmsText
      .replace('!ORG!', () => settings.organisationName)
      .replace('!CODE!', code)
    await new SendSmsUtils()
      .sendSms(h.phone.thePhone, message + ' \n\n@sal.hagai.co #' + code, h, {
        hideInHistory: code
      })
      .then((x) => console.log('sent', x))
  }
  return { requireToSetOtp: true }
}
export class AuthServiceController {
  @BackendMethod({ allowed: true, paramTypes: [String] })
  static async loginFromSms(key: string) {
    let r: LoginResponse = { valid: false }
    //an undefined value is ignored by a `field: value` filter and would match the first helper, `[value]` is not
    if (typeof key !== 'string' || key.length < 10) return r
    let h = await remult.repo(Helpers).findFirst({ shortUrlKey: [key] })

    if (h) {
      r.phone = h.phone.thePhone
      let info = await buildHelperUserInfo(h)
      info.roles = [Sites.getOrgRole(), Roles.smsSignIn]

      h.lastSignInDate = new Date()
      remult.user = info

      await h.save()
      return {
        valid: true,
        authToken: await buildToken(info, await remult.context.getSettings()),
        requirePassword: false
      } as LoginResponse
    }
    return r
  }
  @BackendMethod({ allowed: true })
  static async login(args: loginArgs): Promise<loginResult> {
    let r: loginResult = {}
    let settings = await remult.context.getSettings()
    let h = await remult
      .repo(Helpers)
      .findFirst({ phone: new Phone(args.phone) })
    if (!h) {
      r.invalidUser = true
      return r
    }
    let result = await buildHelperUserInfo(h)
    remult.user = result
    if (settings.enableOtp) {
      if (h.userRequiresPassword()) {
        const codeResult = await requireLoginCode(h, args.otp, settings)
        if (codeResult) return codeResult
      }
    } else {
      let userHasPassword = h.realStoredPassword.length > 0
      if (userHasPassword && !args.password) {
        r.needPasswordToLogin = true
        return r
      }
      if (userHasPassword && args.password) {
        if (!passwordAttempts.tryStart(h.id)) {
          r.invalidPassword = true
          r.requiredToSetPasswordReason = settings.lang.tooManyWrongPasswords
          return r
        }
        if (!(await Helpers.verifyHash(args.password, h.realStoredPassword))) {
          r.invalidPassword = true
          return r
        }
        passwordAttempts.clear(h.id)
        //saved at the end of a successful sign in
        if (Helpers.hashNeedsUpgrade(h.realStoredPassword))
          h.realStoredPassword = await Helpers.generateHash(args.password)
      }

      if (!userHasPassword && h.userRequiresPassword()) {
        //otherwise anyone who knows the phone number could set the first password
        const codeResult = await requireLoginCode(h, args.otp, settings)
        if (codeResult) return codeResult
        h._loginCodeVerified = true
      }

      if (args.newPassword) {
        if (args.password == args.newPassword) {
          r = {
            requiredToSetPassword: true,
            requiredToSetPasswordReason: settings.lang.newPasswordMustBeNew
          }
          return r
        }
        h.password = args.newPassword
        try {
          await h.save()
          args.password = args.newPassword
        } catch (error) {
          let message = h.$.password.error
          if (!message) message = extractError(error)
          r.requiredToSetPassword = true
          r.requiredToSetPasswordReason = message
          return r
        }
      }

      if (
        userHasPassword &&
        settings.daysToForcePasswordChange > 0 &&
        (!h.passwordChangeDate ||
          new Date().getTime() >
            h.passwordChangeDate.getTime() +
              86400000 * settings.daysToForcePasswordChange)
      ) {
        r.requiredToSetPassword = true
        r.requiredToSetPasswordReason = settings.lang.passwordExpired
        return r
      }

      if (h.userRequiresPassword()) {
        let ok = true
        if (!userHasPassword && !args.newPassword) {
          r.requiredToSetPassword = true
          r.requiredToSetPasswordReason =
            settings.lang.adminRequireToSetPassword
          if (!(h.admin || h.distCenterAdmin || h.labAdmin))
            settings.lang.indieRequireToSetPassword
          ok = false
        }
        if (settings.requireEULA && !h.EULASignDate && !args.EULASigned) {
          r.requiredToSignEULA = true
          ok = false
        }
        if (!ok) return r
      }
    }
    if (args.EULASigned && !h.EULASignDate) {
      h.EULASignDate = new Date()
      await h.save()
    }

    h.lastSignInDate = new Date()
    await h.save()
    loginCodes.clear(h.id)
    return { authToken: await buildToken(result, settings) }
  }
  @BackendMethod({ allowed: Allow.authenticated, blockUser: false })
  static async renewToken() {
    if (!remult.authenticated()) return undefined
    let h = await remult.repo(Helpers).findId(remult.user.id)
    if (!h) return undefined
    let newInfo = await buildHelperUserInfo(h)
    if (remult.isAllowed(Roles.smsSignIn))
      newInfo.roles = [Sites.getOrgRole(), Roles.smsSignIn]
    //a volunteer signs in with a phone number only - when promoted, they need to sign in again
    if (
      h.userRequiresPassword() &&
      newInfo.roles.some((role) => !remult.user.roles?.includes(role))
    )
      return undefined
    return buildToken(newInfo, await remult.context.getSettings())
  }

  static async signJwt(result: any, timeToDisconnect: number) {
    let { default: jwt } = await import('jsonwebtoken')
    if (timeToDisconnect)
      return jwt.sign(result, process.env.TOKEN_SIGN_KEY, {
        expiresIn:
          timeToDisconnect * TIMEOUT_MULTIPLIER_IN_SECONDS +
          60 /*to have one more minute on top of the user disconnect time */
      })
    else return jwt.sign(result, process.env.TOKEN_SIGN_KEY)
  }
}
async function buildHelperUserInfo(h: Helpers) {
  let result: UserInfo = {
    id: h.id,
    roles: [Sites.getOrgRole()],
    name: h.name,
    distributionCenter: h.distributionCenter?.id,
    theHelperIAmEscortingId: h.theHelperIAmEscorting?.id,
    escortedHelperName: h.theHelperIAmEscorting
      ? h.theHelperIAmEscorting.name
      : ''
  }
  if (h.admin) {
    if (Sites.isOverviewSchema()) result.roles.push(Roles.overview)
    else {
      result.roles.push(Roles.admin)
      result.roles.push(Roles.distCenterAdmin)
      result.roles.push(Roles.familyAdmin)
      result.roles.push(Roles.callPerson)
    }
    if (
      h.phone.thePhone.endsWith('507330590') ||
      h.phone.thePhone.endsWith('523307014') ||
      h.phone.thePhone.endsWith('544643137') //ohad
    )
      result.roles.push(Roles.superAdmin)
  }
  if (h.distCenterAdmin) {
    result.roles.push(Roles.distCenterAdmin)
  }
  if (h.familyAdmin) {
    result.roles.push(Roles.familyAdmin)
    result.roles.push(Roles.distCenterAdmin)
  }
  if (h.caller && getSettings().usingCallModule)
    result.roles.push(Roles.callPerson)
  if ((await remult.context.getSettings()).isSytemForMlt) {
    if (h.labAdmin || h.admin) result.roles.push(Roles.lab)
    if (h.isIndependent || h.admin || h.distCenterAdmin)
      result.roles.push(Roles.indie)
  }

  return result
}

async function buildToken(result: UserInfo, settings: ApplicationSettings) {
  return AuthServiceController.signJwt(result, settings.timeToDisconnect)
}

export interface loginResult {
  authToken?: string
  needPasswordToLogin?: boolean
  invalidPassword?: boolean
  invalidUser?: boolean
  requiredToSetPassword?: boolean
  requiredToSetPasswordReason?: string
  requireToSetOtp?: boolean
  requiredToSignEULA?: boolean
}
export interface loginArgs {
  otp: string
  phone: string
  password: string
  newPassword: string
  EULASigned: boolean
}

export const TIMEOUT_MULTIPLIER_IN_SECONDS = 60
export const INVALID_TOKEN_ERROR = 'invalid token'
