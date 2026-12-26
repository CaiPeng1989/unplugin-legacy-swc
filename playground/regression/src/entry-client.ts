import { Counter, greet } from './shared'

const app = document.querySelector<HTMLElement>('#app')!
app.dataset.hydrated = String(new Counter().inc())
app.dataset.clientGreet = greet({ name: 'hydrated' })
app.dataset.legacy = String(import.meta.env.LEGACY)
