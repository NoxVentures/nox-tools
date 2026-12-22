import { buildCoin, type FrameworkSnapshot } from './build'

/** Runs the Move compiler (7 MB of WASM) off the page. Gets the contract source only: no key, no account. */
self.onmessage = async ({ data }: MessageEvent<{ source: string }>) => {
  try {
    let snapshots: FrameworkSnapshot
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}sui-compiler/coin-framework.json`)
      if (!response.ok) throw new Error()
      snapshots = await response.json()
    } catch {
      throw new Error('框架资源加载失败')
    }
    self.postMessage(await buildCoin(data.source, snapshots))
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
