import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../utils/authSession', () => ({
    getFreshAccessToken: vi.fn(async () => 'fresh-token')
}))

import { NativeSocketService } from './native-socket'

class FakeWebSocket {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    static instances: FakeWebSocket[] = []

    readyState = FakeWebSocket.CONNECTING
    sent: any[] = []
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onclose: (() => void) | null = null
    onerror: ((error: unknown) => void) | null = null

    url: string

    constructor(url: string) {
        this.url = url
        FakeWebSocket.instances.push(this)
    }

    send(data: string) {
        this.sent.push(JSON.parse(data))
    }

    close() {
        this.readyState = FakeWebSocket.CLOSED
        this.onclose?.()
    }

    open() {
        this.readyState = FakeWebSocket.OPEN
        this.onopen?.()
    }

    receive(message: object) {
        this.onmessage?.({ data: JSON.stringify(message) })
    }

    drop() {
        this.readyState = FakeWebSocket.CLOSED
        this.onclose?.()
    }
}

const latest = () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1]

describe('NativeSocketService', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        FakeWebSocket.instances = []
        vi.stubGlobal('WebSocket', FakeWebSocket)
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it('reconnects with a fresh token after the connection drops', async () => {
        const socket = new NativeSocketService('wss://example.test/ws')
        socket.connect('first-token')
        latest().open()

        latest().drop()
        await vi.advanceTimersByTimeAsync(1000)

        expect(FakeWebSocket.instances).toHaveLength(2)
        expect(latest().url).toContain('token=fresh-token')
        socket.disconnect()
    })

    it('replaces a connection that stopped answering pings', async () => {
        const socket = new NativeSocketService('wss://example.test/ws')
        socket.connect('token')
        latest().open()
        latest().receive({ type: 'pong' })

        await vi.advanceTimersByTimeAsync(80_000)

        expect(FakeWebSocket.instances.length).toBeGreaterThan(1)
        socket.disconnect()
    })

    it('keeps a quiet connection to a server that never answers pings', async () => {
        const socket = new NativeSocketService('wss://example.test/ws')
        socket.connect('token')
        latest().open()

        await vi.advanceTimersByTimeAsync(120_000)

        expect(FakeWebSocket.instances).toHaveLength(1)
        expect(latest().sent.some((m) => m.type === 'ping')).toBe(true)
        socket.disconnect()
    })

    it('reconnects at once when the network comes back', async () => {
        const socket = new NativeSocketService('wss://example.test/ws')
        socket.connect('token')
        latest().open()
        latest().drop()

        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(0)

        expect(FakeWebSocket.instances).toHaveLength(2)
        socket.disconnect()
    })

    it('does not reconnect after an explicit disconnect', async () => {
        const socket = new NativeSocketService('wss://example.test/ws')
        socket.connect('token')
        latest().open()
        socket.disconnect()

        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(60_000)

        expect(FakeWebSocket.instances).toHaveLength(1)
    })
})
