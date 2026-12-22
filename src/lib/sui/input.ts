/** A rejected form value. `field` lets the page mark the control; the message is shown as is. */
export class InputError extends Error {
  readonly field: string
  constructor(field: string, message: string) {
    super(message)
    this.field = field
  }
}

export function integer(value: unknown, min: number, max: number, field: string, label: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new InputError(field, `${label}必须是 ${min}–${max} 的整数`)
  return n
}

/** The source tool reads text areas through FormData, which turns every line ending into CRLF. */
export const formText = (text: string) => text.replace(/\r\n?|\n/g, '\r\n')
