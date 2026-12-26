import { Counter, features, greet } from './shared'

const app = document.querySelector<HTMLElement>('#app')!
app.dataset.page = 'home'
app.dataset.greet = greet({ name: 'home' })
app.dataset.features = String(Object.keys(features).length)
app.dataset.counter = String(new Counter().inc())
app.dataset.legacy = String(import.meta.env.LEGACY)

void import('./lazy').then(({ lazy }) => {
  app.dataset.lazy = lazy
})
