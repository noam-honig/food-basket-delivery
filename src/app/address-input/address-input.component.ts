import {
  Component,
  Input,
  ElementRef,
  ViewChild,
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
  Location,
  getCity,
  GeocodeResult,
  AddressComponent
} from '../shared/googleApiHelpers'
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
  initAddressAutoComplete = false
  checkInput() {
    var x = parseUrlInAddress(this.field.value)
    if (x != this.field.value) {
      setTimeout(() => {
        this.field.value = x
        this.queueSuggest(x)
      }, 50)
    } else {
      this.queueSuggest(this.field.value)
    }
  }

  @ViewChild('addressInput', { static: false }) addressInput: ElementRef

  private suggestBox?: HTMLDivElement
  private suggestItems: PlacePrediction[] = []
  private suggestActive = -1
  private suggestTimer?: ReturnType<typeof setTimeout>
  private suggestSeq = 0
  private suggestToken?: object
  private suggestBounds?: google.maps.LatLngBounds
  private suggestConsumer?: (x: InputAddressResult) => void
  private suggestPlaces?: PlacesLib
  private onSuggestDoc?: (ev: MouseEvent) => void
  private onSuggestReposition?: () => void
  private onSuggestKey?: (ev: KeyboardEvent) => void

  async initAddress(consumer: (x: InputAddressResult) => void) {
    if (this.initAddressAutoComplete) return
    this.initAddressAutoComplete = true
    this.suggestConsumer = consumer

    try {
      await waitForMaps()
      const maps = google.maps as typeof google.maps & {
        importLibrary?(name: string): Promise<PlacesLib>
      }
      this.suggestPlaces = maps.importLibrary
        ? await maps.importLibrary('places')
        : (google.maps.places as unknown as PlacesLib)
      this.suggestToken = new this.suggestPlaces.AutocompleteSessionToken()
    } catch {
      return
    }

    let b = this.settings.forWho.args.bounds
    this.suggestBounds = new google.maps.LatLngBounds(
      new google.maps.LatLng(b.south, b.west),
      new google.maps.LatLng(b.north, b.east)
    )

    const input = this.addressInput.nativeElement as HTMLInputElement
    this.onSuggestKey = (ev) => this.onSuggestKeydown(ev)
    input.addEventListener('keydown', this.onSuggestKey)
    this.onSuggestDoc = (ev) => {
      const target = ev.target as Node
      if (this.suggestBox?.contains(target)) return
      if (input.contains(target)) return
      this.closeSuggest()
    }
    document.addEventListener('mousedown', this.onSuggestDoc)
    this.onSuggestReposition = () => {
      if (this.suggestBox) this.placeSuggestBox()
    }
    window.addEventListener('scroll', this.onSuggestReposition, true)
    window.addEventListener('resize', this.onSuggestReposition)
  }

  private queueSuggest(value: string) {
    if (!this.suggestPlaces) return
    const text = (value ?? '').trim()
    if (this.suggestTimer) clearTimeout(this.suggestTimer)
    if (!text) {
      this.closeSuggest()
      return
    }
    this.suggestTimer = setTimeout(() => {
      void this.loadSuggest(text)
    }, 250)
  }

  private async loadSuggest(text: string) {
    const places = this.suggestPlaces
    if (!places) return
    const seq = ++this.suggestSeq
    try {
      const { suggestions } =
        await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: text,
          sessionToken: this.suggestToken,
          includedRegionCodes: ['il'],
          language: 'he',
          ...(this.suggestBounds
            ? { locationRestriction: this.suggestBounds }
            : {})
        })
      if (seq !== this.suggestSeq) return
      const current = (
        this.addressInput?.nativeElement as HTMLInputElement | undefined
      )?.value?.trim()
      if (current !== text) return
      const items = suggestions
        .map((s) => s.placePrediction)
        .filter((p): p is PlacePrediction => !!p)
      if (!items.length) {
        this.closeSuggest()
        return
      }
      this.suggestItems = items
      this.suggestActive = 0
      this.renderSuggest()
    } catch {
      if (seq === this.suggestSeq) this.closeSuggest()
    }
  }

  private renderSuggest() {
    if (!this.suggestBox) {
      this.suggestBox = document.createElement('div')
      this.suggestBox.className = 'address-suggest'
      this.suggestBox.setAttribute('dir', 'rtl')
    }
    const box = this.suggestBox
    Object.assign(box.style, {
      boxSizing: 'border-box',
      background: '#fff',
      overflowX: 'hidden',
      overflowY: 'auto',
      maxHeight: '240px',
      direction: 'rtl',
      fontFamily: 'Arial, "IBM Plex Sans Hebrew", sans-serif',
      borderRadius: '2px',
      boxShadow: '0 2px 6px rgba(0,0,0,0.3)'
    })
    box.replaceChildren()
    this.suggestItems.forEach((prediction, index) => {
      const item = document.createElement('div')
      item.className = 'address-suggest-item'
      if (index === this.suggestActive) item.classList.add('is-active')
      Object.assign(item.style, {
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        width: '100%',
        height: '32px',
        padding: '0 8px',
        overflow: 'hidden',
        cursor: 'pointer',
        background: index === this.suggestActive ? '#f5f5f5' : '#fff'
      })
      const pin = document.createElement('span')
      Object.assign(pin.style, {
        width: '15px',
        height: '20px',
        flex: '0 0 15px',
        background:
          "center / 15px 20px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23757575' d='M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7zm0 9.5c-1.4 0-2.5-1.1-2.5-2.5S10.6 6.5 12 6.5s2.5 1.1 2.5 2.5S13.4 11.5 12 11.5z'/%3E%3C/svg%3E\")"
      })
      const line = document.createElement('span')
      Object.assign(line.style, {
        flex: '1 1 auto',
        minWidth: '0',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: '#000',
        fontSize: '13px',
        lineHeight: '32px'
      })
      const mainText = prediction.mainText?.text || prediction.text?.text || ''
      appendMatched(line, mainText, prediction.mainText?.matches)
      const secondary = prediction.secondaryText?.text
      if (secondary && secondary !== mainText) {
        const extra = document.createElement('span')
        extra.textContent = ' ' + secondary
        Object.assign(extra.style, { color: '#757575', fontSize: '13px' })
        line.append(extra)
      }
      item.append(pin, line)
      item.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        void this.chooseSuggest(index)
      })
      item.addEventListener('mouseenter', () => {
        this.suggestActive = index
        this.paintSuggestActive()
      })
      box.append(item)
    })
    this.placeSuggestBox()
  }

  private placeSuggestBox() {
    const box = this.suggestBox
    const input = this.addressInput?.nativeElement as
      | HTMLInputElement
      | undefined
    if (!box || !input) return
    const field = input.closest('mat-form-field') as HTMLElement | null
    const rect = (field ?? input).getBoundingClientRect()
    const pane = input.closest('.cdk-overlay-pane') as HTMLElement | null
    const parent = pane ?? document.body
    if (box.parentElement !== parent) parent.appendChild(box)
    const block = fixedContainingBlock(box)
    box.style.position = 'fixed'
    box.style.boxSizing = 'border-box'
    box.style.width = `${rect.width}px`
    box.style.maxWidth = `${rect.width}px`
    box.style.overflowX = 'hidden'
    box.style.zIndex = '100001'
    if (block) {
      const blockRect = block.getBoundingClientRect()
      box.style.top = `${rect.bottom - blockRect.top}px`
      box.style.left = `${rect.left - blockRect.left}px`
    } else {
      box.style.top = `${rect.bottom}px`
      box.style.left = `${rect.left}px`
    }
  }

  private paintSuggestActive() {
    const items = this.suggestBox?.querySelectorAll('.address-suggest-item')
    items?.forEach((el, index) => {
      const active = index === this.suggestActive
      el.classList.toggle('is-active', active)
      ;(el as HTMLElement).style.background = active ? '#f5f5f5' : '#fff'
    })
    const active = items?.[this.suggestActive] as HTMLElement | undefined
    active?.scrollIntoView({ block: 'nearest' })
  }

  private moveSuggest(delta: number) {
    const count = this.suggestItems.length
    if (!count) return
    if (this.suggestActive < 0) {
      this.suggestActive = delta > 0 ? 0 : count - 1
    } else {
      this.suggestActive = (this.suggestActive + delta + count) % count
    }
    this.paintSuggestActive()
  }

  private onSuggestKeydown(ev: KeyboardEvent) {
    if (!this.suggestBox) return
    if (ev.key === 'ArrowDown') {
      ev.preventDefault()
      this.moveSuggest(1)
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault()
      this.moveSuggest(-1)
    } else if (ev.key === 'Enter') {
      ev.preventDefault()
      const index = this.suggestActive >= 0 ? this.suggestActive : 0
      void this.chooseSuggest(index)
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      this.closeSuggest()
    }
  }

  private async chooseSuggest(index: number) {
    const prediction = this.suggestItems[index]
    const consumer = this.suggestConsumer
    if (!prediction || !consumer) return
    this.closeSuggest()
    try {
      const place = prediction.toPlace()
      await place.fetchFields({
        fields: [
          'addressComponents',
          'formattedAddress',
          'location',
          'viewport',
          'id',
          'types'
        ]
      })
      if (this.suggestPlaces) {
        this.suggestToken = new this.suggestPlaces.AutocompleteSessionToken()
      }
      const components = legacyAddressComponents(place.addressComponents)
      const formatted = place.formattedAddress || prediction.text?.text || ''
      const address = getAddress({
        formatted_address: formatted,
        address_components: components
      })
      const loc = place.location
      this.zone.run(() => {
        this.field.value = address
        consumer(
          !loc
            ? {
                autoCompleteResult: undefined!,
                location: undefined!,
                addressByGoogle: undefined!,
                city: undefined!
              }
            : {
                autoCompleteResult: {
                  results: [
                    {
                      address_components: components,
                      formatted_address: formatted,
                      partial_match: false,
                      geometry: {
                        location_type: '',
                        location: toLocation(loc),
                        viewport: place.viewport
                          ? {
                              northeast: toLocation(
                                place.viewport.getNorthEast()
                              ),
                              southwest: toLocation(
                                place.viewport.getSouthWest()
                              )
                            }
                          : undefined
                      },
                      place_id: place.id ?? '',
                      types: place.types ?? []
                    }
                  ],
                  status: 'OK'
                } as GeocodeResult,
                location: {
                  lat: loc.lat(),
                  lng: loc.lng()
                },
                addressByGoogle: address,
                city: getCity(components)
              }
        )
      })
    } catch {}
  }

  private closeSuggest() {
    this.suggestSeq++
    this.suggestItems = []
    this.suggestActive = -1
    this.suggestBox?.remove()
    this.suggestBox = undefined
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
    this.closeSuggest()
    if (this.suggestTimer) clearTimeout(this.suggestTimer)
    const input = this.addressInput?.nativeElement as
      | HTMLInputElement
      | undefined
    if (input && this.onSuggestKey)
      input.removeEventListener('keydown', this.onSuggestKey)
    if (this.onSuggestDoc)
      document.removeEventListener('mousedown', this.onSuggestDoc)
    if (this.onSuggestReposition) {
      window.removeEventListener('scroll', this.onSuggestReposition, true)
      window.removeEventListener('resize', this.onSuggestReposition)
    }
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

function toLocation(l: google.maps.LatLng): Location {
  return {
    lat: l.lat(),
    lng: l.lng()
  }
}

function legacyAddressComponents(
  components:
    | { longText?: string; shortText?: string; types?: string[] }[]
    | undefined
    | null
): AddressComponent[] {
  return (components ?? []).map((c) => ({
    long_name: c.longText ?? '',
    short_name: c.shortText ?? '',
    types: c.types ?? []
  }))
}

function appendMatched(
  parent: HTMLElement,
  text: string,
  matches?: { startOffset?: number; endOffset?: number }[]
) {
  if (!text) return
  const ranges = (matches ?? [])
    .map((m) => ({ start: m.startOffset ?? 0, end: m.endOffset ?? 0 }))
    .filter((m) => m.end > m.start && m.start >= 0 && m.end <= text.length)
    .sort((a, b) => a.start - b.start)
  if (!ranges.length) {
    parent.appendChild(document.createTextNode(text))
    return
  }
  let cursor = 0
  for (const range of ranges) {
    if (range.start < cursor) continue
    if (range.start > cursor)
      parent.appendChild(document.createTextNode(text.slice(cursor, range.start)))
    const mark = document.createElement('span')
    mark.textContent = text.slice(range.start, range.end)
    parent.appendChild(mark)
    cursor = range.end
  }
  if (cursor < text.length)
    parent.appendChild(document.createTextNode(text.slice(cursor)))
}

function fixedContainingBlock(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement
  while (node && node !== document.body) {
    const style = getComputedStyle(node)
    if (
      style.transform !== 'none' ||
      style.filter !== 'none' ||
      style.perspective !== 'none' ||
      style.willChange.includes('transform')
    )
      return node
    node = node.parentElement
  }
  return null
}

async function waitForMaps() {
  const started = Date.now()
  while (Date.now() - started < 8000) {
    if (typeof google !== 'undefined' && google.maps) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Google Maps did not load')
}

interface PlaceText {
  text: string
  matches?: { startOffset?: number; endOffset?: number }[]
}

interface PlacePrediction {
  text?: PlaceText
  mainText?: PlaceText
  secondaryText?: PlaceText
  toPlace(): NewPlace
}

interface NewPlace {
  fetchFields(req: { fields: string[] }): Promise<void>
  formattedAddress?: string
  addressComponents?: {
    longText?: string
    shortText?: string
    types?: string[]
  }[]
  location?: google.maps.LatLng | null
  viewport?: google.maps.LatLngBounds | null
  id?: string
  types?: string[]
}

interface PlacesLib {
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions(req: {
      input: string
      sessionToken?: object
      includedRegionCodes?: string[]
      language?: string
      locationRestriction?: google.maps.LatLngBounds
    }): Promise<{ suggestions: { placePrediction?: PlacePrediction | null }[] }>
  }
  AutocompleteSessionToken: new () => object
}
