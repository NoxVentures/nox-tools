import { InputError } from '../input'
import { parseUnits } from '../units'

/** Coin fields, checks and Move source of the source tool (adapt-sui-service 0b2f673 src/coin.ts). */
export interface CoinMetadata {
  name: string
  symbol: string
  moduleName: string
  typeName: string
  decimals: number
  description: string
  iconUrl: string
  initialSupply: string
  freezeMetadata: boolean
}

export type CoinInput = Record<keyof CoinMetadata, unknown>

const MOVE_KEYWORDS = new Set(
  ('module script fun struct enum use public native friend const let mut if else loop while return abort break continue ' +
    'move copy true false as has acquires entry macro match type for spec invariant Self self vector').split(' '),
)

export const MAX_TEXT_BYTES = 2048

/** The type is always the upper-case module name (one-time witness rule of Sui). */
export const typeNameOf = (moduleName: string) => moduleName.toUpperCase()

const bytes = (text: string) => new TextEncoder().encode(text)

function field(value: unknown, name: keyof CoinMetadata, label: string, max: number, required = false): string {
  if (typeof value !== 'string') throw new InputError(name, `${label}格式无效`)
  const text = value.trim()
  if ((required && !text) || bytes(text).length > max) throw new InputError(name, `${label}不能为空或超过 ${max} 字节`)
  return text
}

export function validateMetadata(data: Partial<CoinInput>): CoinMetadata {
  const name = field(data.name, 'name', '名称', 128, true)
  const symbol = field(data.symbol, 'symbol', '符号', 16, true)
  if (!/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(symbol)) throw new InputError('symbol', '符号使用英文字母开头，最多 16 位字母、数字或下划线')
  const moduleName = field(data.moduleName ?? 'token', 'moduleName', '模块名', 64, true)
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(moduleName) || MOVE_KEYWORDS.has(moduleName)) {
    throw new InputError('moduleName', '模块名须为小写字母开头的字母、数字或下划线，且不能是 Move 关键字')
  }
  const typeName = field(data.typeName ?? typeNameOf(moduleName), 'typeName', '类型名', 64, true)
  if (typeName !== typeNameOf(moduleName)) throw new InputError('moduleName', '类型名必须是模块名的大写形式，例如 adapt::ADAPT')
  const decimals = Number(data.decimals)
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new InputError('decimals', '精度必须为 0–18 的整数')
  const description = field(data.description ?? '', 'description', '描述', MAX_TEXT_BYTES)
  const iconUrl = field(data.iconUrl ?? '', 'iconUrl', '图标链接', MAX_TEXT_BYTES)
  if (iconUrl) {
    let protocol = ''
    try {
      protocol = new URL(iconUrl).protocol
    } catch {
      // reported below
    }
    if (protocol !== 'https:' && protocol !== 'ipfs:') throw new InputError('iconUrl', '图标必须是 HTTPS 或 ipfs:// 链接')
  }
  const initialSupply = field(data.initialSupply, 'initialSupply', '初始供应量', 80, true)
  try {
    parseUnits(initialSupply, decimals)
  } catch (error) {
    throw new InputError('initialSupply', (error as Error).message)
  }
  if (typeof data.freezeMetadata !== 'boolean') throw new InputError('freezeMetadata', '请选择 metadata 是否冻结')
  return { name, symbol, moduleName, typeName, decimals, description, iconUrl, initialSupply, freezeMetadata: data.freezeMetadata }
}

/** Texts go in as byte strings, so nothing the user types can become Move code. */
const hex = (text: string) => `x"${Array.from(bytes(text), (b) => b.toString(16).padStart(2, '0')).join('')}"`

/** The contract, character for character as the source tool writes it. */
export function coinSource(m: CoinMetadata): string {
  const icon = m.iconUrl ? `std::option::some(sui::url::new_unsafe_from_bytes(${hex(m.iconUrl)}))` : 'std::option::none()'
  return `module created_coin::${m.moduleName};
use sui::coin;
use sui::transfer;
use sui::tx_context::{Self, TxContext};
public struct ${m.typeName} has drop {}
fun init(witness: ${m.typeName}, ctx: &mut TxContext) {
    let (mut treasury, metadata) = coin::create_currency(witness, ${m.decimals}, ${hex(m.symbol)}, ${hex(m.name)}, ${hex(m.description)}, ${icon}, ctx);
    let initial = coin::mint(&mut treasury, ${parseUnits(m.initialSupply, m.decimals)}, ctx);
    transfer::public_transfer(initial, tx_context::sender(ctx));
    transfer::public_transfer(treasury, tx_context::sender(ctx));
    ${m.freezeMetadata ? 'transfer::public_freeze_object(metadata);' : 'transfer::public_transfer(metadata, tx_context::sender(ctx));'}
}
`
}
