import { decodeSuiPrivateKey } from '@mysten/sui/cryptography'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1'
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1'
import { InputError } from './input'

/** Same schemes and messages as the source tool (adapt-sui-service 0b2f673 src/wallet.ts). */
export function resolveSigner(privateKey: unknown) {
  if (typeof privateKey !== 'string' || !privateKey.trim()) throw new InputError('privateKey', '请输入发送钱包私钥')
  try {
    const key = privateKey.trim()
    switch (decodeSuiPrivateKey(key).scheme) {
      case 'ED25519':
        return Ed25519Keypair.fromSecretKey(key)
      case 'Secp256k1':
        return Secp256k1Keypair.fromSecretKey(key)
      case 'Secp256r1':
        return Secp256r1Keypair.fromSecretKey(key)
      default:
        throw new Error('unsupported')
    }
  } catch {
    // SDK parse errors may contain the submitted secret: never pass them on.
    throw new InputError('privateKey', '私钥格式无效，请输入完整的 suiprivkey1… 格式私钥')
  }
}

export type SuiSigner = ReturnType<typeof resolveSigner>

export function assertSender(signer: SuiSigner, expectedAddress: string) {
  if (signer.toSuiAddress() !== expectedAddress) throw new InputError('privateKey', '发送钱包与预览不一致，请重新校验并预览')
}
