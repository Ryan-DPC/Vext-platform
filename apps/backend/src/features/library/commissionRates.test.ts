import { describe, expect, test } from 'bun:test';
import { computeNewSaleSplit, RESALE_DEVELOPER_RATE, RESALE_PLATFORM_RATE } from './commissionRates';

describe('computeNewSaleSplit', () => {
    test('keeps 12% for the platform and leaves 88% to the developer', () => {
        expect(computeNewSaleSplit(10)).toEqual({ price: 10, platformFee: 1.2, developerShare: 8.8 });
    });

    test('never loses a cent to rounding', () => {
        for (let cents = 0; cents <= 10_000; cents++) {
            const { price, platformFee, developerShare } = computeNewSaleSplit(cents / 100);
            expect(Math.round(platformFee * 100) + Math.round(developerShare * 100)).toBe(Math.round(price * 100));
        }
    });
});

test('resale fees add up to 8%', () => {
    expect(RESALE_PLATFORM_RATE + RESALE_DEVELOPER_RATE).toBeCloseTo(0.08, 10);
});
