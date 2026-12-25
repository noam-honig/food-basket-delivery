import { InMemoryDataProvider, remult } from 'remult'
import { Roles } from '../auth/roles'
import { DeliveryStatus } from '../families/DeliveryStatus'
import { TranslationOptions } from '../translate'
import { InitContext } from '../helpers/init-context'
import { ApplicationSettings, getSettings } from './ApplicationSettings'
import { SettingsService } from './SettingsService'

//Adding a field here makes it public, also to people that did not sign in
const GUEST_FIELDS = [
  'currentUserIsValidForAppLoadTest',
  'forWho',
  'id',
  'logoUrl',
  'organisationName',
  ...[1, 2, 3, 4].flatMap((i) => [
    `questionForRegistration${i}Caption`,
    `questionForRegistration${i}Values`
  ]),
  'redTitleBar',
  'registerAskEmail',
  'registerAskPreferredDistributionAreaAddress',
  'registerAskPreferredFinishAddress',
  'registerAskTz',
  'registerRequireTz',
  'requireComplexPassword',
  'requireConfidentialityApprove',
  'timeToDisconnect'
]

describe('settings in the api', () => {
  let prevUser: typeof remult.user
  let prevProvider: typeof remult.dataProvider
  beforeEach(async () => {
    prevUser = remult.user
    prevProvider = remult.dataProvider
    remult.dataProvider = new InMemoryDataProvider()
    remult.context.getSite = () => ''
    remult.user = undefined
    await InitContext(remult)
  })
  afterEach(() => {
    remult.user = prevUser
    remult.dataProvider = prevProvider
  })
  const signIn = (...roles: string[]) =>
    (remult.user = roles ? ({ id: 'h', name: 'h', roles } as any) : undefined)
  const visible = () =>
    Object.keys(
      remult.repo(ApplicationSettings).create({ id: 1 })._.toApiJson()
    ).sort()

  it('guests only get what they need', () => {
    expect(visible()).toEqual([...GUEST_FIELDS].sort())
  })
  it('each role gets its fields', () => {
    const has = (field: string) => visible().includes(field)
    const check = (expected: Record<string, boolean>) => {
      for (const field in expected)
        expect(has(field)).withContext(field).toBe(expected[field])
    }
    signIn()
    check({
      organisationName: true,
      helpPhone: true,
      message1Text: true,
      addressApiResult: true,
      showCompanies: false,
      webhookUrl: false
    })
    signIn(Roles.smsSignIn)
    check({ helpPhone: true, webhookUrl: false })
    signIn(Roles.distCenterAdmin)
    check({
      helpPhone: true,
      showCompanies: true,
      checkDuplicatePhones: true,
      webhookUrl: false,
      smsText: false,
      phoneStrategy: false
    })
    signIn(Roles.admin, Roles.distCenterAdmin, Roles.familyAdmin)
    const hidden = remult
      .repo(ApplicationSettings)
      .metadata.fields.toArray()
      .map((f) => f.key)
      .filter((key) => !has(key))
    expect(hidden).toEqual(['smsCredentials'])
  })
  it('values that depend on the settings are updated when they are reloaded', async () => {
    const repo = remult.repo(ApplicationSettings)
    const { usingSelfPickupModule } = DeliveryStatus
    signIn(Roles.admin)
    try {
      const service = new SettingsService(undefined)
      await service.reload()
      const mem = remult.dataProvider as InMemoryDataProvider
      mem.rows[repo.metadata.key] = [
        {
          id: 1,
          organisationName: 'org',
          forWho: (TranslationOptions.Families as any).id
        }
      ]
      service.instance = await repo.findFirst()
      await service.reload()
      expect(getSettings().organisationName).toBe('org')
      expect(getSettings().boxes1Name).toBeFalsy()

      Object.assign(mem.rows[repo.metadata.key][0], {
        boxes1Name: 'box',
        helpText: 'help',
        usingSelfPickupModule: true
      })
      await service.reload()
      expect(getSettings().boxes1Name).toBe('box')
      expect(getSettings().helpText).toBe('help')
      expect(DeliveryStatus.usingSelfPickupModule).toBe(true)
    } finally {
      DeliveryStatus.usingSelfPickupModule = usingSelfPickupModule
    }
  })
})
