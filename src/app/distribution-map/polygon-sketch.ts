const CLICK_DELAY_MS = 250
export const MIN_POLYGON_POINTS = 3

/**
 * Collects the points of a polygon from map clicks. A click is held briefly
 * before it counts, because google maps also fires `click` for each half of a
 * double click.
 */
export class PolygonSketch<T> {
  readonly points: T[] = []
  private pending?: { point: T; timer: ReturnType<typeof setTimeout> }

  constructor(private readonly onPoint: (point: T) => void) {}

  get canFinish() {
    return this.points.length >= MIN_POLYGON_POINTS
  }

  click(point: T) {
    this.cancelPending()
    const timer = setTimeout(() => this.flush(), CLICK_DELAY_MS)
    this.pending = { point, timer }
  }

  /** Adds the point, and returns true if the polygon is complete */
  doubleClick(point: T) {
    this.cancelPending()
    this.add(point)
    return this.canFinish
  }

  /** Counts a click that is still held */
  flush() {
    const pending = this.pending
    this.cancelPending()
    if (pending) this.add(pending.point)
  }

  cancelPending() {
    if (this.pending) clearTimeout(this.pending.timer)
    this.pending = undefined
  }

  private add(point: T) {
    this.points.push(point)
    this.onPoint(point)
  }
}
