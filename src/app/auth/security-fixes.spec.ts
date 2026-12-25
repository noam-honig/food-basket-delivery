import { InMemoryDataProvider, remult, SqlDatabase } from 'remult'
import { actionInfo } from 'remult/internals'
import { RegisterToEvent } from '../event-info/RegisterToEvent'
import { FamilyImage } from '../families/DeiveryImages'
import { Families, FamiliesWithoutUserRestrictions } from '../families/families'
import { volunteersInEvent } from '../events/events'
import { SqlBuilder, SqlFor } from '../model-shared/SqlBuilder'
import { Phone } from '../model-shared/phone'
import { FamilyDeliveries } from '../families/FamilyDeliveries'
import { Helpers } from '../helpers/helpers'
import { initConfig, InitContext } from '../helpers/init-context'
import { ApplicationSettings } from '../manage/ApplicationSettings'
import { OverviewController } from '../overview/overview.controller'
import { checkSchemaName, Sites } from '../sites/sites'
import { AuthServiceController } from './auth-service.controller'
import { Roles } from './roles'
import {
  CitiesStats,
  CitiesStatsPerDistCenter
} from '../family-deliveries/family-deliveries-stats'
import { MemoryStats } from '../server/stats'

const KEY = '1234567890'

describe('security fixes', () => {
  let mem: InMemoryDataProvider
  let prevUser: typeof remult.user
  let prevProvider: typeof remult.dataProvider
  let prevRunningOnServer: boolean
  let prevSignJwt: typeof AuthServiceController.signJwt

  beforeEach(async () => {
    prevUser = remult.user
    prevProvider = remult.dataProvider
    prevRunningOnServer = actionInfo.runningOnServer
    prevSignJwt = AuthServiceController.signJwt
    initConfig.disableForTesting = true
    actionInfo.runningOnServer = true
    AuthServiceController.signJwt = async (x) => JSON.stringify(x)
    mem = new InMemoryDataProvider()
    remult.dataProvider = mem
    remult.user = undefined
    remult.context.getSite = () => ''
    await InitContext(remult)
    const settings = new ApplicationSettings()
    remult.context.getSettings = async () => settings
  })
  afterEach(() => {
    remult.user = prevUser
    remult.dataProvider = prevProvider
    actionInfo.runningOnServer = prevRunningOnServer
    AuthServiceController.signJwt = prevSignJwt
  })
  const rows = (entity: any, data: any[]) =>
    (mem.rows[remult.repo<any>(entity).metadata.key] = data)

  it('loginFromSms requires a real key', async () => {
    rows(Helpers, [
      { id: 'h0', name: 'no key', phone: '0500000000', shortUrlKey: '' },
      { id: 'h1', name: 'with key', phone: '0500000001', shortUrlKey: KEY }
    ])
    for (const key of [undefined, null, '', 'short', [KEY], { $ne: 'x' }]) {
      const r = await AuthServiceController.loginFromSms(key as any)
      expect(r.valid).toBe(false)
      expect(r.authToken).toBeUndefined()
      expect(remult.user).toBeUndefined()
    }
  })

  it('family self order requires a real key', async () => {
    const families = [
      { id: 'f0', name: 'no key', shortUrlKey: '', status: 0 },
      { id: 'f1', name: 'with key', shortUrlKey: KEY, status: 0 }
    ]
    //the lookup uses an entity without a key, stored by its dbName
    mem.rows['families'] = families
    expect((await Families.getFamilyByShortUrl(KEY))?.id).toBe('f1')
    for (const url of [undefined, null, '', { $ne: 'x' }])
      expect(await Families.getFamilyByShortUrl(url as any)).toBeUndefined()
  })

  describe('family images', () => {
    beforeEach(async () => {
      //visibleToCourier is an sql expression, the in memory db looks it up by that expression
      const visibleToCourier = await remult
        .repo(FamilyDeliveries)
        .fields.visibleToCourier.getDbName()
      rows(Helpers, [
        { id: 'h1', name: 'h1', phone: '0500000001' },
        { id: 'h2', name: 'h2', phone: '0500000002' }
      ])
      const delivery = {
        archive: false,
        [visibleToCourier]: true,
        deliverStatus: 0
      }
      rows(FamilyDeliveries, [
        { ...delivery, id: 'd1', family: 'f1', courier: 'h1' },
        { ...delivery, id: 'd2', family: 'f2', courier: 'h2' }
      ])
      rows(FamilyImage, [
        { id: 'i1', familyId: 'f1', image: 'image1' },
        { id: 'i2', familyId: 'f2', image: 'image2' }
      ])
    })
    const check = async (family: any, delivery: any, images: string[]) => {
      expect(
        (await FamilyDeliveries.getFamilyImages(family, delivery)).map(
          (x) => x.image
        )
      ).toEqual(images)
      expect(await FamilyDeliveries.hasFamilyImages(family, delivery)).toBe(
        images.length > 0
      )
    }
    it('volunteer only sees families they deliver to', async () => {
      remult.user = { id: 'h1', name: 'h1', roles: [] } as any
      await check('f1', 'd1', ['image1'])
      await check('f2', 'd2', [])
      await check('f2', 'd1', [])
      await check('f2', undefined, [])
      await check(undefined, 'd1', [])
      await check('f2', 'missing', [])
    })
    it('admin sees all', async () => {
      remult.user = { id: 'h1', name: 'h1', roles: [Roles.admin] } as any
      await check('f2', 'd2', ['image2'])
    })
  })

  describe('families access', () => {
    const user = (...roles: string[]) =>
      (remult.user = {
        id: 'h1',
        name: 'h1',
        roles,
        distributionCenter: 'c1'
      } as any)
    const familiesSql = async (entity: any = Families) => {
      const sql = new SqlBuilder()
      const f = SqlFor(remult.repo<any>(entity)) as any
      return await sql.query({ select: () => [f.id], from: f })
    }
    beforeEach(() => {
      rows(Helpers, [{ id: 'h1', name: 'h1', phone: '0500000001' }])
      rows(Families, [
        { id: 'f1', name: 'f1', defaultDistributionCenter: 'c1', status: 0 },
        { id: 'f2', name: 'f2', defaultDistributionCenter: 'c2', status: 0 }
      ])
    })
    const ids = async () =>
      (await remult.repo(Families).find()).map((x) => x.id).sort()

    it('repository only returns families the user may see', async () => {
      expect(await ids()).toEqual([])
      user()
      expect(await ids()).toEqual([])
      user(Roles.distCenterAdmin)
      expect(await ids()).toEqual([])
      user(Roles.distCenterAdmin, Roles.familyAdmin)
      expect(await ids()).toEqual(['f1'])
      user(Roles.admin)
      expect(await ids()).toEqual(['f1', 'f2'])
    })
    it('SqlBuilder applies the same restriction', async () => {
      expect(await familiesSql()).toContain('1 = 0')
      user()
      expect(await familiesSql()).toContain('1 = 0')
      user(Roles.distCenterAdmin, Roles.familyAdmin)
      expect(await familiesSql()).toContain("defaultDistributionCenter = 'c1'")
      user(Roles.admin)
      expect(await familiesSql()).not.toContain('where')
      user()
      expect(await familiesSql(FamiliesWithoutUserRestrictions)).not.toContain(
        'where'
      )
    })
    it('a caller can query families and deliveries without a loop', async () => {
      const helper = await remult.repo(Helpers).findId('h1')
      user(Roles.callPerson)
      let calls = 0
      remult.context.getCurrentUser = async () => {
        if (++calls > 20) throw 'infinite loop'
        return helper
      }
      const command = () => ({
        execute: async () => ({
          rows: [],
          getColumnKeyInResultForIndexInSelect: () => ''
        }),
        addParameterAndReturnSqlToken: (x: any) => "'" + x + "'",
        param: (x: any) => "'" + x + "'"
      })
      remult.dataProvider = new SqlDatabase({
        createCommand: command,
        getLimitSqlSyntax: () => '',
        entityIsUsedForTheFirstTime: async () => {},
        transaction: async () => {},
        end: async () => {}
      } as any)
      expect(await familiesSql()).toContain('1 = 0')
      expect(await remult.repo(Families).find()).toEqual([])
      expect(await remult.repo(FamilyDeliveries).find()).toEqual([])
      expect(calls).toBeGreaterThan(0)
    })
  })

  it('volunteers cannot register others to events through the api', () => {
    const { metadata } = remult.repo(volunteersInEvent)
    const canUpdateHelper = () => {
      const { allowApiUpdate } = metadata.fields.helper.options
      return remult.isAllowed(allowApiUpdate as string[])
    }
    remult.user = { id: 'h1', name: 'h1', roles: [] } as any
    expect(metadata.apiInsertAllowed()).toBeFalsy()
    expect(canUpdateHelper()).toBeFalsy()
    remult.user = { id: 'h1', roles: [Roles.distCenterAdmin] } as any
    expect(metadata.apiInsertAllowed()).toBe(true)
    expect(canUpdateHelper()).toBe(true)
  })

  it('stats entities are not available through the api', () => {
    remult.user = { id: 'h1', name: 'h1', roles: [Roles.admin] } as any
    for (const entity of [MemoryStats, CitiesStats, CitiesStatsPerDistCenter]) {
      const { metadata } = remult.repo<any>(entity)
      expect(metadata.apiReadAllowed).toBeFalsy()
      expect(metadata.apiInsertAllowed()).toBeFalsy()
    }
  })

  it('first helper becomes admin, except in the overview site', async () => {
    const register = async (site: string) => {
      remult.dataProvider = new InMemoryDataProvider()
      remult.context.getSite = () => site
      return await remult
        .repo(Helpers)
        .insert({ name: 'first', phone: new Phone('0500000001') })
    }
    expect((await register('abc')).admin).toBe(true)
    expect((await register(Sites.guestSchema)).admin).not.toBe(true)
  })

  it('schema name must be a plain identifier', () => {
    for (const name of [
      undefined,
      '',
      'a;select 1',
      "a'b",
      'a b',
      'a,b',
      'a\n'
    ])
      expect(() => checkSchemaName(name)).toThrow()
    for (const name of ['guest', 'abc_1', 'Abc'])
      expect(checkSchemaName(name)).toBe(name)
  })

  it('new schema id must be a plain identifier', async () => {
    for (const id of [undefined, '', 'a;select 1', "a'b", 'a b', '1a', 'Abc'])
      expect(await OverviewController.validateNewSchema(id)).not.toBe('')
    expect(await OverviewController.validateNewSchema('abc_1')).toBe('')
  })

  it('registerVolunteerToEvent rejects an unknown site', async () => {
    const { multipleSites, schemas, getDataProviderForOrg } = Sites
    let requested = 0
    try {
      Sites.multipleSites = true
      Sites.schemas = ['abc']
      Sites.getDataProviderForOrg = () => {
        requested++
        return mem
      }
      for (const site of ['other', 'abc;select 1']) {
        let error: any
        try {
          await new RegisterToEvent().registerVolunteerToEvent('1', site, true)
        } catch (err) {
          error = err
        }
        expect(error).toBe('Invalid site')
      }
      expect(requested).toBe(0)
    } finally {
      Object.assign(Sites, { multipleSites, schemas, getDataProviderForOrg })
    }
  })
})
