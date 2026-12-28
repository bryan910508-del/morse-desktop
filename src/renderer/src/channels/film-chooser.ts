// #453 (the user 12-26, contracts/987-channel-post-viewer.md §4; the phones' rule is the same): which film of a channel's list plays where it stands.
// The one seen most, over half of it, begins once the list has rested; under half it stops at once, and there is never more than one.

// A list its films stand in. Its sound is off until it is turned on at one of them, and goes on with the films after it.
export class FilmScreen { sound = false }
export interface FilmPlace { screen: FilmScreen; seen: number; turn(on: boolean): void }

export const filmRestMs = 250
const half = .5
// How much is seen of what the window could show of it: one taller than the window is wholly seen as it fills it.
export function filmSeen({ boundingClientRect: whole, intersectionRect: seen, rootBounds }: Pick<IntersectionObserverEntry, 'boundingClientRect' | 'intersectionRect' | 'rootBounds'>): number {
  return whole.width > 0 && whole.height > 0 ? Math.min(1, seen.width / whole.width * seen.height / Math.min(whole.height, rootBounds?.height || whole.height)) : 0
}

// Where each film stood as it was let go, in its card or in the viewer: seen again in either, it goes on from there.
export class FilmTimes {
  private readonly times = new Map<string, number>()
  constructor(private readonly most = 100) {}
  at(key: string): number { return this.times.get(key) ?? 0 }
  keep(key: string, film: { currentTime: number; duration: number } | null): void {
    if (!film || !Number.isFinite(film.duration)) return
    this.times.delete(key); this.times.set(key, film.currentTime)
    if (this.times.size > this.most) this.times.delete(this.times.keys().next().value!)
  }
}

export class FilmChooser {
  private readonly places = new Set<FilmPlace>()
  private readonly known = new WeakSet<FilmScreen>()
  // Two lists may stand beside each other (the channel tab and an open channel): the one opened or touched last goes first.
  private front: FilmScreen | null = null
  private now: FilmPlace | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  add(place: FilmPlace): () => void {
    this.places.add(place)
    if (!this.known.has(place.screen)) { this.known.add(place.screen); this.front = place.screen }
    return () => { if (!this.places.delete(place)) return; if (place === this.now) this.play(null); this.rest() }
  }
  saw(place: FilmPlace, seen: number): void { place.seen = seen; if (place === this.now && seen <= half) this.play(null); this.rest() }
  // Its list was scrolled or pressed.
  moved(screen: FilmScreen): void { this.front = screen; this.rest() }

  private rest(): void { clearTimeout(this.timer); this.timer = setTimeout(() => this.choose(), filmRestMs) }
  private choose(): void {
    const seen = [...this.places].filter(place => place.seen > half), front = seen.filter(place => place.screen === this.front)
    const most = (front.length ? front : seen).reduce<FilmPlace | null>((best, place) => !best || place.seen > best.seen || (place.seen === best.seen && place === this.now) ? place : best, null)
    this.play(most)
  }
  private play(next: FilmPlace | null): void {
    if (next === this.now) return
    const last = this.now
    this.now = next; last?.turn(false); next?.turn(true)
  }
}
