import { DeliveryStatus } from '../families/DeliveryStatus'
import { translationConfig } from '../translate'
import { Injectable } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { Sites } from '../sites/sites'
import {
  ApplicationSettings,
  setSettingsForSite,
  PhoneOption,
  RemovedFromListExcelImportStrategy
} from './ApplicationSettings'

@Injectable()
export class SettingsService {
  constructor(private http: HttpClient) {}
  instance: ApplicationSettings
  async init() {
    this.instance = await ApplicationSettings.getAsync()
    await this.updateDerivedValues()
  }
  /** the server returns more fields after signing in, so the settings need to be loaded again when the user changes */
  async reload() {
    if (!this.instance) return
    try {
      await this.instance._.reload()
      await this.updateDerivedValues()
    } catch (err) {
      console.error('failed to reload settings', err)
    }
  }
  private async updateDerivedValues() {
    setSettingsForSite(Sites.getValidSchemaFromContext(), this.instance)

    translationConfig.forWho = () => this.instance.forWho
    DeliveryStatus.usingSelfPickupModule = this.instance.usingSelfPickupModule
    ;(await import('../helpers/helpers')).Helpers.usingCompanyModule =
      this.instance.showCompanies

    PhoneOption.assignerOrOrg.name = this.instance.lang.assignerOrOrg
    PhoneOption.familyHelpPhone.name = this.instance.lang.familyHelpPhone
    PhoneOption.familySource.name = this.instance.lang.familySourcePhone
    PhoneOption.otherPhone.name = this.instance.lang.otherPhone

    RemovedFromListExcelImportStrategy.displayAsError.caption =
      this.instance.lang.RemovedFromListExcelImportStrategy_displayAsError
    RemovedFromListExcelImportStrategy.showInUpdate.caption =
      this.instance.lang.RemovedFromListExcelImportStrategy_showInUpdate
    RemovedFromListExcelImportStrategy.ignore.caption =
      this.instance.lang.RemovedFromListExcelImportStrategy_ignore

    this.instance.updateStaticTexts()
  }
}
