/** Share of a new game sale kept by the platform; the developer receives the rest. */
export const NEW_SALE_PLATFORM_RATE = 0.12;

/** Resale fees, 8% in total. Keep in sync with apps/frontend/src/utils/resaleFees.ts. */
export const RESALE_PLATFORM_RATE = 0.05;
export const RESALE_DEVELOPER_RATE = 0.03;

export interface NewSaleSplit {
    price: number;
    platformFee: number;
    developerShare: number;
}

export function roundMoney(value: number): number {
    return Math.round(value * 100) / 100;
}

export function computeNewSaleSplit(price: number): NewSaleSplit {
    const cleanPrice = roundMoney(price);
    const platformFee = roundMoney(cleanPrice * NEW_SALE_PLATFORM_RATE);
    return {
        price: cleanPrice,
        platformFee,
        // Derived by subtraction so that both parts always add up to the price paid.
        developerShare: roundMoney(cleanPrice - platformFee)
    };
}
