/**
 * Local wallet-group data (NV-203 §2 contract). Same shape as Robots `src/types/wallet.ts`
 * so a group rebuilt here from the same private keys has the same wallets.
 */
export interface Wallet {
  privateKey: string
  address: string
  publicKey?: string
}

export interface WalletGroup {
  id: string
  name: string
  tag: string
  wallets: Wallet[]
  walletCount: number
  createdAt: string
  updatedAt: string
}

export interface WalletGroupInput {
  name: string
  tag: string
  privateKeys: string[]
}

/** Limits carried over unchanged from Robots (WalletGenerateModal / AddWalletModal). */
export const GENERATE_MAX = 2000
export const ADD_GENERATE_MAX = 20
