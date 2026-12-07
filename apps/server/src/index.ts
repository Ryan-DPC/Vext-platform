import dotenv from 'dotenv';
dotenv.config();
import { connectDB } from './config/db';
import { setWebSocketServer } from './services/websocket.service';
import { VersionCheckerJob } from './jobs/version-checker.job';
import { createWsApp } from './wsApp';

// Initialize and start VersionChecker
const versionChecker = new VersionCheckerJob();
versionChecker.start();

const PORT = process.env.PORT || 3002;

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET === 'default_secret') {
    throw new Error("JWT_SECRET est absent ou trop faible (32 caractères minimum).");
}

// Connect Database
await connectDB();

// Origines autorisées : app Tauri, dev local, plus CORS_ORIGINS (liste séparée par des virgules)
const ALLOWED_ORIGINS: (string | RegExp)[] = [
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
    'http://localhost:5173',
    'http://localhost:8081',
    ...(process.env.CORS_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean)
];

const { app, attachServer } = createWsApp({
    jwtSecret: JWT_SECRET,
    allowedOrigins: ALLOWED_ORIGINS
});

app.listen(PORT);

if (app.server) {
    attachServer(app.server);
    setWebSocketServer(app.server);
    console.log(`🦊 WebSocket Server running at ${app.server.hostname}:${app.server.port}`);
}

// Global Types
declare global {
    interface WebSocketData {
        userId?: string;
        username?: string;
    }
}

