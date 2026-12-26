import { PolygonSketch } from '../distribution-map/polygon-sketch'
import { placeToGeocodeResult } from './google-places'
import { isTemporaryGeocodeError } from './googleApiHelpers'
import { parseComputeRoutesResponse } from './routes-api'

describe('google apis', () => {
  describe('routes', () => {
    it('uses the optimized order and treats omitted values as zero', () => {
      expect(
        parseComputeRoutesResponse(
          {
            routes: [
              {
                optimizedIntermediateWaypointIndex: [1, 0],
                legs: [
                  { duration: '0s' },
                  { distanceMeters: 1200, duration: '65s' }
                ]
              }
            ]
          },
          2
        )
      ).toEqual({
        status: 'OK',
        routes: [
          {
            waypoint_order: [1, 0],
            legs: [
              { distance: { value: 0 }, duration: { value: 0 } },
              { distance: { value: 1200 }, duration: { value: 65 } }
            ]
          }
        ]
      })
    })
    it('keeps the original order when not optimized', () => {
      const r = parseComputeRoutesResponse({ routes: [{ legs: [] }] }, 3)
      expect(r.routes[0].waypoint_order).toEqual([0, 1, 2])
    })
    it('reports errors and missing routes', () => {
      expect(
        parseComputeRoutesResponse(
          { error: { status: 'PERMISSION_DENIED', message: 'no' } },
          1
        )
      ).toEqual({ status: 'PERMISSION_DENIED', error_message: 'no' })
      expect(parseComputeRoutesResponse({}, 1).status).toBe('ZERO_RESULTS')
    })
  })

  it('converts a place to the geocode structure', () => {
    const point = (lat: number, lng: number) =>
      ({ lat: () => lat, lng: () => lng }) as google.maps.LatLng
    const place = {
      id: 'abc',
      formattedAddress: 'Dizengoff 50, Tel Aviv',
      addressComponents: [
        { longText: 'Tel Aviv', shortText: 'TLV', types: ['locality'] }
      ],
      location: point(32, 34),
      types: ['street_address'],
      fetchFields: async () => {}
    }
    const r = placeToGeocodeResult(place)
    expect(r.geometry.location).toEqual({ lat: 32, lng: 34 })
    expect(r.address_components).toEqual([
      { long_name: 'Tel Aviv', short_name: 'TLV', types: ['locality'] }
    ])
    expect(placeToGeocodeResult({ ...place, location: undefined })).toBe(
      undefined
    )
  })

  it('only treats key, quota and server problems as temporary', () => {
    expect(isTemporaryGeocodeError('REQUEST_DENIED')).toBe(true)
    expect(isTemporaryGeocodeError('OK')).toBe(false)
    expect(isTemporaryGeocodeError('ZERO_RESULTS')).toBe(false)
  })

  describe('polygon sketch', () => {
    beforeEach(() => jasmine.clock().install())
    afterEach(() => jasmine.clock().uninstall())

    it('counts a double click as one point', () => {
      const added: number[] = []
      const s = new PolygonSketch<number>((p) => added.push(p))
      for (const p of [1, 2]) {
        s.click(p)
        jasmine.clock().tick(300)
      }
      s.click(3)
      s.click(3)
      expect(s.doubleClick(3)).toBe(true)
      jasmine.clock().tick(300)
      expect(added).toEqual([1, 2, 3])
    })
    it('does not finish with fewer than three points', () => {
      const s = new PolygonSketch<number>(() => {})
      expect(s.doubleClick(1)).toBe(false)
      expect(s.canFinish).toBe(false)
    })
  })
})
