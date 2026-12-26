import { greet } from './shared'

const app = document.querySelector<HTMLElement>('#app')!
app.dataset.page = 'about'
app.dataset.greet = greet({ name: 'about' })
app.dataset.legacy = String(import.meta.env.LEGACY)
