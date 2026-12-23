import { t, TypeCompiler } from 'elysia/type-system';
import type { Static, TSchema } from 'elysia';

/**
 * TypeBox schemas for WebSocket payloads, compiled once at startup.
 *
 * Payloads come straight from clients, so every field read by a handler is
 * typed and bounded here: an object sent where a string is expected (NoSQL
 * operator injection) or an oversized text is dropped before it reaches the
 * database or the other players.
 */

const OBJECT_ID_PATTERN = '^[a-fA-F0-9]{24}$';

export const WS_LIMITS = {
    chatContent: 2000,
    globalChatContent: 2000,
    lobbyCode: 64
} as const;

const ObjectIdString = t.String({ pattern: OBJECT_ID_PATTERN });
const LobbyCode = t.String({ minLength: 1, maxLength: WS_LIMITS.lobbyCode });

export const WsSchemas = {
    chatSend: t.Object({
        toUserId: ObjectIdString,
        content: t.String({ minLength: 1, maxLength: WS_LIMITS.chatContent })
    }),
    chatTyping: t.Object({
        toUserId: ObjectIdString
    }),
    groupIdOnly: t.Object({
        groupId: ObjectIdString
    }),
    groupSendMessage: t.Object({
        groupId: ObjectIdString,
        content: t.String({ minLength: 1, maxLength: WS_LIMITS.chatContent })
    }),
    globalChat: t.Union([
        t.String({ minLength: 1, maxLength: WS_LIMITS.globalChatContent }),
        t.Object({ content: t.String({ minLength: 1, maxLength: WS_LIMITS.globalChatContent }) })
    ]),
    lobbyCode: LobbyCode,
    lobbyInvite: t.Object({
        // The desktop client sends `friendId`; `userId` is kept for older clients.
        userId: t.Optional(ObjectIdString),
        friendId: t.Optional(ObjectIdString),
        lobbyId: LobbyCode
    })
} as const;

type Checker = { Check: (value: unknown) => boolean };
const compiled = new Map<TSchema, Checker>();

function checkerFor(schema: TSchema): Checker {
    let checker = compiled.get(schema);
    if (!checker) {
        checker = TypeCompiler.Compile(schema);
        compiled.set(schema, checker);
    }
    return checker;
}

/** Returns true when `value` matches `schema`, narrowing its type. */
export function isValidPayload<S extends TSchema>(schema: S, value: unknown): value is Static<S> {
    return checkerFor(schema).Check(value);
}

/** Sends the standard error event used by every WebSocket handler. */
export function sendInvalidPayload(ws: any, type: string): void {
    ws.send(JSON.stringify({
        type: 'error',
        data: { code: 'ERR_VALIDATION', message: `Invalid payload for ${type}` }
    }));
}

// Precompile every schema so the first message of each type pays no compilation cost.
for (const schema of Object.values(WsSchemas)) {
    checkerFor(schema);
}
