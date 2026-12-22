import { MovePackageFetcher, dumpMovePackage, initMovePackageBuilder } from '@zktx.io/sui-move-builder'

export interface CompiledCoin {
  modules: string[]
  dependencies: string[]
}
/** Package name → file path → text: the Move framework snapshot in public/sui-compiler/coin-framework.json. */
export type FrameworkSnapshot = Record<string, Record<string, string>>

const MOVE_TOML =
  '[package]\nname="created_coin"\nedition="2024.beta"\n[dependencies]\nSui={local="sui-framework"}\n[addresses]\ncreated_coin="0x0"\n'

/** Serves the packaged framework only; the compiler never downloads a dependency. */
class SnapshotFetcher extends MovePackageFetcher {
  private readonly snapshots: FrameworkSnapshot
  constructor(snapshots: FrameworkSnapshot) {
    super()
    this.snapshots = snapshots
  }
  async fetch(): Promise<Record<string, string>> {
    throw new Error('不允许远程依赖')
  }
  async fetchFile(): Promise<string | null> {
    return null
  }
  override fetchLocal = async (path: string): Promise<Record<string, string>> => {
    const name = path.split('/').pop() ?? ''
    if (!Object.hasOwn(this.snapshots, name)) throw new Error('未知依赖')
    return this.snapshots[name]
  }
}

/** Compiles the coin contract with the options of the source tool (web/compiler-worker.js). */
export async function buildCoin(source: string, snapshots: FrameworkSnapshot): Promise<CompiledCoin> {
  try {
    await initMovePackageBuilder()
  } catch {
    throw new Error('浏览器编译器加载失败，请刷新页面')
  }
  const result = await dumpMovePackage({
    files: { 'Move.toml': MOVE_TOML, 'sources/token.move': source },
    fetcher: new SnapshotFetcher(snapshots),
    network: 'mainnet',
    silenceWarnings: true,
  })
  if ('error' in result) throw new Error('合约编译失败，请检查模块命名和 metadata')
  return { modules: result.modules, dependencies: result.dependencies }
}
