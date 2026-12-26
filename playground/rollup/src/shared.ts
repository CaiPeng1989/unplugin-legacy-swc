export interface User {
  name?: string
}

export const greeting = (user?: User): string => user?.name ?? 'world'

export class Box {
  #n = 1
  inc(): number {
    return ++this.#n
  }
}

export const entries = Object.fromEntries([['a', 1]])
