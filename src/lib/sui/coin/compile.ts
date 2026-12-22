import type { CompiledCoin } from './build'

const TIMEOUT_MS = 120_000

/** Compiles in a worker of its own, ended after each run. Aborting ends the worker too. */
export function compileCoin(source: string, signal?: AbortSignal): Promise<CompiledCoin> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' })
    const end = (settle: () => void) => {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      settle()
    }
    const onAbort = () => end(() => reject(new DOMException('编译已取消', 'AbortError')))
    const timer = window.setTimeout(() => end(() => reject(new Error('编译超时，请重试预览'))), TIMEOUT_MS)
    worker.onmessage = ({ data }: MessageEvent<CompiledCoin | { error: string }>) =>
      end(() => ('error' in data ? reject(new Error(data.error)) : resolve(data)))
    worker.onerror = () => end(() => reject(new Error('浏览器编译器加载失败，请刷新页面')))
    signal?.addEventListener('abort', onAbort)
    if (signal?.aborted) onAbort()
    else worker.postMessage({ source })
  })
}
