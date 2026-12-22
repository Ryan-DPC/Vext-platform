export type ErrorCode =
    | 'ERR_BAD_REQUEST'
    | 'ERR_UNAUTHORIZED'
    | 'ERR_FORBIDDEN'
    | 'ERR_NOT_FOUND'
    | 'ERR_CONFLICT'
    | 'ERR_VALIDATION'
    | 'ERR_RATE_LIMIT'
    | 'ERR_INTERNAL';

export interface StandardErrorResponse {
    success: false;
    code: ErrorCode | string;
    message: string;
}

export class AppError extends Error {
    public readonly status: number;
    public readonly code: ErrorCode | string;

    constructor(status: number, code: ErrorCode | string, message: string) {
        super(message);
        this.name = 'AppError';
        this.status = status;
        this.code = code;
    }
}

export function errorResponse(code: ErrorCode | string, message: string): StandardErrorResponse {
    return {
        success: false,
        code,
        message
    };
}

export function statusToErrorCode(status: number): ErrorCode {
    switch (status) {
        case 400:
            return 'ERR_BAD_REQUEST';
        case 401:
            return 'ERR_UNAUTHORIZED';
        case 403:
            return 'ERR_FORBIDDEN';
        case 404:
            return 'ERR_NOT_FOUND';
        case 409:
            return 'ERR_CONFLICT';
        case 422:
            return 'ERR_VALIDATION';
        case 429:
            return 'ERR_RATE_LIMIT';
        default:
            return status >= 400 && status < 500 ? 'ERR_BAD_REQUEST' : 'ERR_INTERNAL';
    }
}

/**
 * One readable sentence naming the first invalid field. Clients display `message` as is, and the
 * raw Elysia message is a JSON dump of the schema and of the submitted values, passwords included.
 */
export function validationMessage(error: unknown): string {
    const path = (error as { valueError?: { path?: unknown } } | null)?.valueError?.path;
    const field = typeof path === 'string' ? path.split('/').filter(Boolean).join('.') : '';
    return field
        ? `Requête invalide : le champ « ${field} » est manquant ou incorrect.`
        : 'Requête invalide.';
}

export function elysiaErrorHandler({
    code,
    error,
    set
}: {
    code: string | number;
    error: unknown;
    set: { status?: number | string };
}): StandardErrorResponse {
    if (error instanceof AppError) {
        set.status = error.status;
        return errorResponse(error.code, error.message);
    }

    if (code === 'VALIDATION') {
        set.status = 422;
        return errorResponse('ERR_VALIDATION', validationMessage(error));
    }

    if (code === 'NOT_FOUND') {
        set.status = 404;
        return errorResponse('ERR_NOT_FOUND', 'Route not found');
    }

    if (code === 'PARSE') {
        set.status = 400;
        return errorResponse('ERR_BAD_REQUEST', 'Invalid request payload');
    }

    const numericStatus = typeof set.status === 'number' && set.status >= 400 ? set.status : 500;
    set.status = numericStatus;
    const message =
        error instanceof Error && error.message
            ? error.message
            : 'Internal server error';

    return errorResponse(statusToErrorCode(numericStatus), message);
}
