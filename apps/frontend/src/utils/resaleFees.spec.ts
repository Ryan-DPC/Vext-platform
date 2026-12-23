import { describe, expect, it } from 'vitest'
import { computeResaleFees, formatRate, RESALE_DEVELOPER_RATE, RESALE_PLATFORM_RATE } from './resaleFees'

describe('computeResaleFees', () => {
  it('takes 5% for the platform and 3% for the developer', () => {
    expect(computeResaleFees(10)).toEqual({ platformFee: 0.5, developerFee: 0.3, sellerReceives: 9.2 })
  })

  it('rounds each fee to the cent like the backend', () => {
    expect(computeResaleFees(19.99)).toEqual({ platformFee: 1, developerFee: 0.6, sellerReceives: 18.39 })
  })
})

describe('formatRate', () => {
  it('formats the displayed rates', () => {
    expect([RESALE_PLATFORM_RATE, RESALE_DEVELOPER_RATE].map(formatRate)).toEqual(['5%', '3%'])
  })
})
