export const greeting = (user?: { name?: string }) => user?.name ?? 'world'

export class Box {
  #n = 1
  inc() {
    return ++this.#n
  }
}

export const entries = Object.fromEntries([['a', 1]])
