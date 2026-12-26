interface User {
  name?: string
}

const globalUser = (globalThis as typeof globalThis & { user?: User }).user
const greet = (user?: User): string => `${user?.name ?? 'world'}!`
const squares: number[] = [1, 2, 3].map((n) => n ** 2)

class Counter {
  #value = 0
  inc(): number {
    return ++this.#value
  }
}

const app = document.querySelector<HTMLElement>('#app')!
app.textContent = `${greet(globalUser)} ${squares.join(',')} legacy=${import.meta.env.LEGACY}`
console.log(new Counter().inc())

void import('./async').then(({ loaded }) => {
  app.textContent += ` ${loaded}`
})
