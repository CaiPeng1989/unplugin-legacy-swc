import { features, greet } from './shared'

export function render(): string {
  return `<div id="app" data-ssr="true" data-greet="${greet({ name: 'ssr' })}" data-features="${Object.keys(features).length}"></div>`
}
