/// <reference types="@types/googlemaps" />
import type { AddressComponent, Location, Result } from './googleApiHelpers'

// `@types/googlemaps` predates the new Places API, so the parts in use are typed here
interface PlacesLibrary {
  AutocompleteSessionToken: new () => object
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions(request: {
      input: string
      sessionToken: object
      language?: string
      region?: string
      locationBias?: google.maps.LatLngBoundsLiteral
    }): Promise<{ suggestions: { placePrediction?: PlacePrediction }[] }>
  }
}
interface PlacePrediction {
  text: { text: string }
  mainText?: { text: string }
  secondaryText?: { text: string }
  toPlace(): Place
}
interface Place {
  id: string
  formattedAddress?: string
  addressComponents?: {
    longText?: string
    shortText?: string
    types: string[]
  }[]
  location?: google.maps.LatLng
  viewport?: google.maps.LatLngBounds
  types?: string[]
  fetchFields(request: { fields: string[] }): Promise<unknown>
}

export interface AddressSuggestion {
  text: string
  mainText: string
  secondaryText: string
  prediction: PlacePrediction
}

/**
 * Address suggestions using the new Places API. Google bills all the requests
 * from the first keystroke to the selected place as a single session.
 */
export class AddressSuggestions {
  private sessionToken?: object

  constructor(
    private options: {
      language: string
      region: string
      bounds: google.maps.LatLngBoundsLiteral
    }
  ) {}

  async search(input: string): Promise<AddressSuggestion[]> {
    const places: PlacesLibrary = await (google.maps as any).importLibrary(
      'places'
    )
    this.sessionToken ??= new places.AutocompleteSessionToken()
    const { west, south, east, north } = this.options.bounds
    const { suggestions } =
      await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input,
        sessionToken: this.sessionToken,
        language: this.options.language,
        region: this.options.region,
        locationBias: { west, south, east, north }
      })
    return suggestions
      .map((s) => s.placePrediction)
      .filter((p) => p)
      .map((prediction) => ({
        text: prediction.text.text,
        mainText: prediction.mainText?.text ?? prediction.text.text,
        secondaryText: prediction.secondaryText?.text ?? '',
        prediction
      }))
  }

  /** Loads the selected place, in the same structure the geocode api returns */
  async getDetails(suggestion: AddressSuggestion): Promise<Result | undefined> {
    this.sessionToken = undefined
    const place = suggestion.prediction.toPlace()
    await place.fetchFields({
      fields: [
        'id',
        'addressComponents',
        'formattedAddress',
        'location',
        'viewport',
        'types'
      ]
    })
    return placeToGeocodeResult(place)
  }
}

export function placeToGeocodeResult(place: Place): Result | undefined {
  if (!place.location) return undefined
  return {
    address_components: (place.addressComponents ?? []).map(
      (c): AddressComponent => ({
        long_name: c.longText ?? '',
        short_name: c.shortText ?? '',
        types: c.types
      })
    ),
    formatted_address: place.formattedAddress ?? '',
    partial_match: false,
    geometry: {
      location_type: '',
      location: toLocation(place.location),
      viewport: place.viewport && {
        northeast: toLocation(place.viewport.getNorthEast()),
        southwest: toLocation(place.viewport.getSouthWest())
      }
    },
    place_id: place.id,
    types: place.types ?? []
  }
}

function toLocation(l: google.maps.LatLng): Location {
  return { lat: l.lat(), lng: l.lng() }
}
