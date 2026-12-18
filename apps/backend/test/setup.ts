/**
 * Test preload: config/jwt validates JWT_SECRET when first imported, and Bun runs
 * every test file in one process in no guaranteed order. Setting the shared test
 * secret here keeps files that import auth code directly independent of file order.
 * The value must match the SECRET constant used by the route tests.
 */
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
