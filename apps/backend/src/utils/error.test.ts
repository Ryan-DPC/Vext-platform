import { describe, expect, test } from 'bun:test';
import { Elysia, t } from 'elysia';
import { AppError, elysiaErrorHandler, errorResponse, statusToErrorCode } from './error';

describe('standardisation des erreurs', () => {
    test('errorResponse retourne le format constant', () => {
        expect(errorResponse('ERR_NOT_FOUND', 'Introuvable')).toEqual({
            success: false,
            code: 'ERR_NOT_FOUND',
            message: 'Introuvable'
        });
    });

    test('statusToErrorCode mappe les statuts HTTP courants', () => {
        expect(statusToErrorCode(400)).toBe('ERR_BAD_REQUEST');
        expect(statusToErrorCode(401)).toBe('ERR_UNAUTHORIZED');
        expect(statusToErrorCode(403)).toBe('ERR_FORBIDDEN');
        expect(statusToErrorCode(404)).toBe('ERR_NOT_FOUND');
        expect(statusToErrorCode(422)).toBe('ERR_VALIDATION');
        expect(statusToErrorCode(500)).toBe('ERR_INTERNAL');
    });

    test('elysiaErrorHandler normalise AppError, VALIDATION et NOT_FOUND', async () => {
        const app = new Elysia()
            .onError(elysiaErrorHandler)
            .get('/app-error', () => {
                throw new AppError(403, 'ERR_FORBIDDEN', 'Accès refusé');
            })
            .post('/validate', ({ body }) => body, {
                body: t.Object({ name: t.String() })
            });

        const resApp = await app.handle(new Request('http://localhost/app-error'));
        expect(resApp.status).toBe(403);
        expect(await resApp.json()).toEqual({
            success: false,
            code: 'ERR_FORBIDDEN',
            message: 'Accès refusé'
        });

        const resNotFound = await app.handle(new Request('http://localhost/unknown'));
        expect(resNotFound.status).toBe(404);
        expect(await resNotFound.json()).toEqual({
            success: false,
            code: 'ERR_NOT_FOUND',
            message: 'Route not found'
        });

        const resVal = await app.handle(new Request('http://localhost/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
        }));
        expect(resVal.status).toBe(422);
        const valJson: any = await resVal.json();
        expect(valJson.success).toBe(false);
        expect(valJson.code).toBe('ERR_VALIDATION');
        expect(typeof valJson.message).toBe('string');
    });

    test('a validation error names the field without echoing the submitted values', async () => {
        const app = new Elysia()
            .onError(elysiaErrorHandler)
            .post('/validate', ({ body }) => body, {
                body: t.Object({
                    password: t.String({ minLength: 8 }),
                    links: t.Optional(t.Object({ website: t.String() }))
                })
            });
        const messageFor = async (body: unknown) => {
            const res = await app.handle(new Request('http://localhost/validate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            }));
            expect(res.status).toBe(422);
            return ((await res.json()) as { message: string }).message;
        };

        const shortPassword = await messageFor({ password: 's3cret' });
        expect(shortPassword).toContain('« password »');
        expect(shortPassword).not.toContain('s3cret');
        expect(await messageFor({ password: 'long-enough', links: { website: 42 } })).toContain('« links.website »');
    });
});
