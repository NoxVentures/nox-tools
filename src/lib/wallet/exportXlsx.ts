import * as XLSX from 'xlsx'
import type { WalletGroup } from './types'

/*
 * Excel export, migrated unchanged from Robots `handleExportWallets` (one sheet per group with 序号/地址/私钥,
 * plus a 汇总 sheet). The file is generated and saved in the browser only.
 */

const sanitizeSheetName = (name: string): string => {
  const invalidChars = /[:\\/?*[\]]/g
  const cleaned = name
    .replace(invalidChars, '_')
    .trim()
    .replace(/^'+|'+$/g, '')
  return cleaned.substring(0, 31)
}

const makeUniqueSheetName = (workbook: XLSX.WorkBook, baseName: string): string => {
  const name = sanitizeSheetName(baseName)
  if (!workbook.SheetNames.includes(name)) return name
  let i = 1
  for (;;) {
    const suffix = `_${i++}`
    const candidate = sanitizeSheetName(baseName.substring(0, 31 - suffix.length) + suffix)
    if (!workbook.SheetNames.includes(candidate)) return candidate
  }
}

export function buildWalletWorkbook(walletGroups: WalletGroup[]): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  walletGroups.forEach((group) => {
    const sheetData = [
      ['钱包序号', '钱包地址', '私钥'],
      ...group.wallets.map((wallet, index) => [(index + 1).toString(), wallet.address, wallet.privateKey]),
    ]
    const worksheet = XLSX.utils.aoa_to_sheet(sheetData)
    worksheet['!cols'] = [{ wch: 10 }, { wch: 45 }, { wch: 70 }]
    XLSX.utils.book_append_sheet(workbook, worksheet, makeUniqueSheetName(workbook, `${group.name}_${group.tag}`))
  })
  const summary = [
    ['钱包组名称', '标签', '钱包数量', '创建时间'],
    ...walletGroups.map((group) => [group.name, group.tag, group.walletCount, new Date(group.createdAt).toLocaleString()]),
  ]
  const summarySheet = XLSX.utils.aoa_to_sheet(summary)
  summarySheet['!cols'] = [{ wch: 20 }, { wch: 15 }, { wch: 12 }, { wch: 20 }]
  XLSX.utils.book_append_sheet(workbook, summarySheet, '汇总')
  return workbook
}

export function exportFileName(date = new Date()): string {
  return `钱包组导出_${date.toISOString().slice(0, 10)}.xlsx`
}

/** Writes the workbook as a browser download. Throws on failure; the caller reports it. */
export function exportWalletGroups(walletGroups: WalletGroup[]): string {
  const name = exportFileName()
  XLSX.writeFile(buildWalletWorkbook(walletGroups), name)
  return name
}
