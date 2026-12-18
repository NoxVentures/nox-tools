/** Top-bar page navigation. Tools not yet migrated (NV-208) are listed on the home page, not here. */
export const NAV_ITEMS = [
  { to: '/', label: '首页' },
  { to: '/wallets', label: '钱包' },
  { to: '/disperse', label: '批量分发' },
  { to: '/batchtrade', label: '批量交易' },
] as const
