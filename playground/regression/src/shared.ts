export interface User {
  name?: string
}

export const greet = (user?: User): string => `hello ${user?.name ?? 'world'}`

export const features = Object.fromEntries([
  ['esm', true],
  ['ssr', true]
])

export class Counter {
  #value = 0
  inc(): number {
    return ++this.#value
  }
}
