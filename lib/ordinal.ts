/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st ... */
export function ordinal(value: number): string {
  const j = value % 10
  const k = value % 100
  if (j === 1 && k !== 11) return `${value}st`
  if (j === 2 && k !== 12) return `${value}nd`
  if (j === 3 && k !== 13) return `${value}rd`
  return `${value}th`
}
