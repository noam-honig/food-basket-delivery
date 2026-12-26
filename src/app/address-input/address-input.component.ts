import {
  Component,
  Input,
  NgZone,
  AfterViewInit
} from '@angular/core'
import { ErrorStateMatcher } from '@angular/material/core'
import {
  CustomComponentArgs,
  CustomDataComponent
} from '../common-ui-elements/interfaces'

import { FieldRef } from 'remult'
import { parseUrlInAddress } from '../families/families'
import { ApplicationSettings } from '../manage/ApplicationSettings'
import {
  getAddress,
  getCity,
  isGpsAddress,
  Result
} from '../shared/googleApiHelpers'
import { AddressSuggestion, AddressSuggestions } from '../shared/google-places'
import { InputAddressResult } from '../helpers/init-context'

@Component({
  selector: 'app-address-input',
  templateUrl: './address-input.component.html',
  styleUrls: ['./address-input.component.scss']
})
export class AddressInputComponent
  implements AfterViewInit, CustomDataComponent
{
  @Input() field: FieldRef<unknown, string>
  @Input() autoInit: boolean = false
  @Input() caption: string
  onSelect?: (result: InputAddressResult) => void
  constructor(private settings: ApplicationSettings, private zone: NgZone) {}
  set args(
    value: CustomComponentArgs<
      (result: InputAddressResult, entityInstance: unknown) => void
    >
  ) {
    this.field = value.fieldRef as FieldRef<any, string>
    if (value.args) {
      this.onSelect = (result) => {
        value.args(result, value.fieldRef.container)
      }
    }
    this.autoInit = true
  }
  private consumer?: (x: InputAddressResult) => void
  private addressSuggestions?: AddressSuggestions
  private searchTimer?: ReturnType<typeof setTimeout>
  suggestions: AddressSuggestion[] = []

  checkInput() {
    var x = parseUrlInAddress(this.field.value)
    if (x != this.field.value) {
      setTimeout(() => {
        this.field.value = x
      }, 50)
    }
    this.suggest(x)
  }

  initAddress(consumer: (x: InputAddressResult) => void) {
    if (this.consumer) return
    this.consumer = consumer
    const { bounds, googleMapCountry } = this.settings.forWho.args
    this.addressSuggestions = new AddressSuggestions({
      language: this.settings.lang.languageCode,
      region: googleMapCountry,
      bounds
    })
  }

  private suggest(address: string) {
    clearTimeout(this.searchTimer)
    if (!this.addressSuggestions) return
    if (!address.trim() || isGpsAddress(address)) {
      this.suggestions = []
      return
    }
    const timer = (this.searchTimer = setTimeout(async () => {
      let result: AddressSuggestion[] = []
      try {
        result = await this.addressSuggestions.search(address)
      } catch (err) {
        console.error('google address suggestions failed', err)
      }
      // google's promises can resolve outside of angular's zone
      if (timer == this.searchTimer)
        this.zone.run(() => (this.suggestions = result))
    }, 250))
  }

  async selectSuggestion(suggestion: AddressSuggestion) {
    clearTimeout(this.searchTimer)
    this.searchTimer = undefined
    let place: Result | undefined
    try {
      place = await this.addressSuggestions.getDetails(suggestion)
    } catch (err) {
      console.error('google place details failed', err)
    }
    // without a location, the server geocodes the address when it's saved
    if (!place || this.field.value != suggestion.text) return
    this.zone.run(() => {
      this.suggestions = []
      this.field.value = getAddress({
        formatted_address: suggestion.text,
        address_components: place.address_components
      })
      this.consumer({
        autoCompleteResult: { results: [place], status: 'OK' },
        location: place.geometry.location,
        addressByGoogle: getAddress(place),
        city: getCity(place.address_components)
      })
    })
  }

  getError() {
    return this.field.error
  }

  ngAfterViewInit() {
    if (this.autoInit) {
      this.initAddress((x) => {
        this.onSelect?.(x)
      })
    }
  }
  ngOnDestroy(): void {
    clearTimeout(this.searchTimer)
    this.searchTimer = undefined
  }
  ngErrorStateMatches = new (class extends ErrorStateMatcher {
    constructor(public parent: AddressInputComponent) {
      super()
    }
    isErrorState() {
      return !!this.parent.field.error
    }
  })(this)
}
