/** Displayed fee estimate. Keep in sync with apps/backend/src/features/library/commissionRates.ts. */
export const RESALE_PLATFORM_RATE = 0.05
export const RESALE_DEVELOPER_RATE = 0.03

export interface ResaleFees {
  platformFee: number
  developerFee: number
  sellerReceives: number
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100

export const formatRate = (rate: number): string => `${Math.round(rate * 100)}%`

export function computeResaleFees(price: number): ResaleFees {
  const cleanPrice = roundMoney(price)
  const platformFee = roundMoney(cleanPrice * RESALE_PLATFORM_RATE)
  const developerFee = roundMoney(cleanPrice * RESALE_DEVELOPER_RATE)
  return {
    platformFee,
    developerFee,
    sellerReceives: roundMoney(cleanPrice - platformFee - developerFee),
  }
}
