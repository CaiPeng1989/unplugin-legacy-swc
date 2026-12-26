export async function loadLabel(): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 20))
  return 'lazy-ok'
}
