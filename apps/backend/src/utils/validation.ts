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

/** A numeric query parameter used as a 1-based page number. */
export const PageQuery = () => t.Optional(t.Numeric({ minimum: 1, maximum: 10_000, multipleOf: 1 }));

/** A MongoDB ObjectId or a game folder name: older clients send either form. */
export const GameIdentifier = () => BoundedString(LIMITS.gameIdentifier);

/** An optional price bound of a search. Clients send an empty string when the filter is not set. */
export const PriceFilterQuery = () =>
    t.Optional(t.String({ pattern: '^(\\d+(\\.\\d+)?)?$', maxLength: 16 }));

/** An http(s) URL. An empty string means "not set". */
export const OptionalHttpUrl = () =>
    t.Optional(t.String({ pattern: '^(https?://\\S+)?$', maxLength: LIMITS.url }));

/** An optional text that clients may also send as null, as stored in older documents. */
export const NullableText = (maxLength: number) =>
    t.Optional(t.Union([t.String({ maxLength }), t.Null()]));

/** Upper bounds shared by several features. */
export const LIMITS = {
    chatContent: 1000,
    gameKey: 128,
    gameName: 100,
    gameIdentifier: 128,
    url: 2048,
    email: 254,
    searchText: 200,
    description: 2000,
    shortText: 200,
    token: 128,
    lobbyId: 64,
    socketId: 128,
    categoryName: 50,
    categoryIcon: 32,
    askingPrice: 100_000,
    statValue: 1_000_000
} as const;
