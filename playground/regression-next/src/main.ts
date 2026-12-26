class Counter {
  #value = 0
  inc(): number {
    return ++this.#value
  }
}

async function run(): Promise<void> {
  const counter = new Counter()
  counter.inc()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const lazyMod = await import('./lazy')
  const label = await lazyMod.loadLabel()

  const app = document.querySelector<HTMLElement>('#app')!
  app.dataset.asyncResult = 'async-ok'
  app.dataset.privateCount = String(counter.inc() - 1)
  app.dataset.lazy = label
  app.dataset.legacy = String(import.meta.env.LEGACY)
}

void run()
