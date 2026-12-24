export const DRAW_CLICK_DELAY_MS = 250
export const MIN_POLYGON_POINTS = 3

export class PolygonSketch<T> {
  readonly points: T[] = []
  finished = false
  private pending?: ReturnType<typeof setTimeout>

  constructor(private readonly onPoint: (point: T) => void) {}

  click(point: T) {
    if (this.finished) return
    this.cancelPending()
    this.pending = setTimeout(() => {
      this.pending = undefined
      this.commit(point)
    }, DRAW_CLICK_DELAY_MS)
  }

  doubleClick(point: T): boolean {
    if (this.finished) return false
    this.cancelPending()
    this.commit(point)
    if (this.points.length < MIN_POLYGON_POINTS) return false
    this.finished = true
    return true
  }

  reset() {
    this.cancelPending()
    this.points.length = 0
    this.finished = false
  }

  dispose() {
    this.cancelPending()
  }

  private commit(point: T) {
    this.points.push(point)
    this.onPoint(point)
  }

  private cancelPending() {
    if (!this.pending) return
    clearTimeout(this.pending)
    this.pending = undefined
  }
}
