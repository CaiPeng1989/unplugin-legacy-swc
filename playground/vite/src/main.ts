interface User {
  name?: string
}

const greet = (user?: User): string => `${user?.name ?? 'world'}!`
const values: number[] = [1, 2, 3].map((n) => n ** 2)

export class App {
  #count = 0
  next(): number {
    return ++this.#count
  }
}

const app = document.querySelector<HTMLElement>('#app')!
app.textContent = `${greet({})} ${values.join(',')} legacy=${import.meta.env.LEGACY}`

void import('./async').then(({ loaded }) => {
  app.textContent += ` ${loaded}`
})
