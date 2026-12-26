import type { Location } from './googleApiHelpers'

// https://developers.google.com/maps/documentation/routes/compute_route_directions
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes'

export interface RouteLeg {
  distance: { value: number } // meters
  duration: { value: number } // seconds
}

export interface RouteResult {
  status: string
  error_message?: string
  routes?: { waypoint_order: number[]; legs: RouteLeg[] }[]
}

interface ComputeRoutesResponse {
  error?: { status?: string; message?: string }
  routes?: {
    optimizedIntermediateWaypointIndex?: number[]
    // Google omits fields that are zero
    legs?: { distanceMeters?: number; duration?: string }[]
  }[]
}

export function parseComputeRoutesResponse(
  response: ComputeRoutesResponse,
  stopCount: number
): RouteResult {
  if (response?.error)
    return {
      status: response.error.status || 'UNKNOWN_ERROR',
      error_message: response.error.message
    }
  const route = response?.routes?.[0]
  if (!route) return { status: 'ZERO_RESULTS' }
  return {
    status: 'OK',
    routes: [
      {
        waypoint_order:
          route.optimizedIntermediateWaypointIndex ??
          Array.from({ length: stopCount }, (_, i) => i),
        legs: (route.legs ?? []).map((leg) => ({
          distance: { value: leg.distanceMeters ?? 0 },
          duration: { value: parseFloat(leg.duration ?? '0') }
        }))
      }
    ]
  }
}

export async function computeRoute(args: {
  origin: Location
  destination: Location
  stops: Location[]
  optimize: boolean
  languageCode?: string
}): Promise<RouteResult> {
  const waypoint = ({ lat, lng }: Location) => ({
    location: { latLng: { latitude: lat, longitude: lng } }
  })
  let result: RouteResult
  try {
    const response = await fetch(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': process.env.GOOGLE_GECODE_API_KEY ?? '',
        'X-Goog-FieldMask':
          'routes.optimizedIntermediateWaypointIndex,routes.legs.distanceMeters,routes.legs.duration'
      },
      body: JSON.stringify({
        origin: waypoint(args.origin),
        destination: waypoint(args.destination),
        intermediates: args.stops.map(waypoint),
        optimizeWaypointOrder: args.optimize && args.stops.length > 0,
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        languageCode: args.languageCode
      })
    })
    result = parseComputeRoutesResponse(
      await response.json(),
      args.stops.length
    )
  } catch (err) {
    result = { status: 'UNKNOWN_ERROR', error_message: err?.message }
  }
  if (result.status != 'OK')
    console.error('google routes api error', result.status, result.error_message)
  return result
}
