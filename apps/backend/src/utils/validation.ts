import { t } from 'elysia';

/**
 * Shared TypeBox building blocks for route validation.
 *
 * Elysia strips properties that are not declared in a schema (normalize mode),
 * so unknown fields never reach the services, and every declared field is typed:
 * an object such as `{ "$gt": "" }` sent where a string is expected is rejected
 * with a 422 before any MongoDB query is built.
 */

export const OBJECT_ID_PATTERN = '^[a-fA-F0-9]{24}$';

/** A MongoDB ObjectId in its 24 hex characters string form. */
export const ObjectIdString = (options: { description?: string } = {}) =>
    t.String({ pattern: OBJECT_ID_PATTERN, ...options });

/** A string bounded in length. Empty strings are rejected unless `minLength` is 0. */
export const BoundedString = (maxLength: number, minLength = 1) =>
    t.String({ minLength, maxLength });

/** A numeric query parameter (string in the URL, coerced to a number) used as a page size. */
export const LimitQuery = (maximum: number) =>
    t.Optional(t.Numeric({ minimum: 1, maximum, multipleOf: 1 }));

/** Upper bounds shared by several features. */
export const LIMITS = {
    chatContent: 1000,
    gameKey: 128,
    gameName: 100,
    token: 128,
    lobbyId: 64,
    socketId: 128,
    categoryName: 50,
    categoryIcon: 32,
    askingPrice: 100_000,
    statValue: 1_000_000
} as const;
