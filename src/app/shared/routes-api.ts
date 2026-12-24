const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes'
const MAX_STOPS = 25

export type RouteHttpResponse = { json: () => Promise<unknown> }
export type RouteHttp = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<RouteHttpResponse>

type RouteWaypoint =
  | { address: string }
  | { location: { latLng: { latitude: number; longitude: number } } }

type ComputeRoutesBody = {
  origin: RouteWaypoint
  destination: RouteWaypoint
  travelMode: 'DRIVE'
  routingPreference: 'TRAFFIC_UNAWARE'
  languageCode?: string
  intermediates?: RouteWaypoint[]
  optimizeWaypointOrder?: boolean
}

export type LegacyDirectionsResult = {
  status: string
  error_message?: string
  routes?: {
    waypoint_order: number[]
    legs: { distance: { value: number }; duration: { value: number } }[]
  }[]
}

export function toRouteWaypoint(value: string): RouteWaypoint {
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/)
  if (!match) return { address: value }
  return {
    location: {
      latLng: {
        latitude: Number(match[1]),
        longitude: Number(match[2])
      }
    }
  }
}

function durationSeconds(duration: unknown): number {
  if (typeof duration === 'number') return duration
  if (typeof duration !== 'string') return 0
  const match = duration.match(/^(\d+(?:\.\d+)?)s$/)
  return match ? Number(match[1]) : 0
}

export function legacyDirectionsFromRoutes(
  body: unknown,
  intermediateCount: number,
  optimize: boolean
): LegacyDirectionsResult {
  const payload = body as {
    error?: { status?: string; message?: string }
    routes?: {
      optimizedIntermediateWaypointIndex?: number[]
      legs?: { distanceMeters?: number; duration?: string }[]
    }[]
  }
  if (!payload || payload.error || !payload.routes?.length) {
    return {
      status: payload?.error?.status || 'REQUEST_DENIED',
      error_message: payload?.error?.message
    }
  }
  const route = payload.routes[0]
  const optimized = route.optimizedIntermediateWaypointIndex
  const waypointOrder =
    optimize && Array.isArray(optimized)
      ? optimized
      : Array.from({ length: intermediateCount }, (_, i) => i)
  return {
    status: 'OK',
    routes: [
      {
        waypoint_order: waypointOrder,
        legs: (route.legs ?? []).map((leg) => ({
          distance: { value: leg.distanceMeters ?? 0 },
          duration: { value: durationSeconds(leg.duration) }
        }))
      }
    ]
  }
}

export async function requestComputeRoutes(
  waypoints: string[],
  origin: string,
  destination: string,
  optimize: boolean,
  apiKey: string,
  call: RouteHttp,
  languageCode?: string
): Promise<LegacyDirectionsResult | Record<string, never>> {
  if (waypoints.length > MAX_STOPS) return {}
  if (!origin || !destination) {
    console.error(
      'error in google route api',
      'INVALID_REQUEST',
      'missing origin or destination'
    )
    return { status: 'INVALID_REQUEST' }
  }
  if (!apiKey) {
    console.error('error in google route api', 'REQUEST_DENIED', 'missing API key')
    return { status: 'REQUEST_DENIED' }
  }

  const body: ComputeRoutesBody = {
    origin: toRouteWaypoint(origin),
    destination: toRouteWaypoint(destination),
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_UNAWARE'
  }
  if (languageCode) body.languageCode = languageCode
  if (waypoints.length) {
    body.intermediates = waypoints.map(toRouteWaypoint)
    if (optimize) body.optimizeWaypointOrder = true
  }

  try {
    const response = await call(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.optimizedIntermediateWaypointIndex,routes.legs.distanceMeters,routes.legs.duration'
      },
      body: JSON.stringify(body)
    })
    const payload = await response.json()
    const result = legacyDirectionsFromRoutes(
      payload,
      waypoints.length,
      optimize
    )
    if (result.status != 'OK') {
      console.error(
        'error in google route api',
        result.status,
        result.error_message
      )
    }
    return result
  } catch (error) {
    console.error('error in google route api', 'REQUEST_DENIED', error)
    return { status: 'REQUEST_DENIED' }
  }
}
