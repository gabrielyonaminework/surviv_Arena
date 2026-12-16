import { sha256Hex } from "./sha256.ts";

/**
 * The invite of a room: its code and a secret that only lives in the `#` part of the link, which
 * the browser never sends to any server. The signaling server only sees `inviteAuth(secret)`, a
 * hash of it: the host sends it when it creates the room, and a guest that cannot send the same
 * value is refused (`invalid_secret`). A room code alone is not enough to get in.
 *
 * Link: `https://site/?arena=ABCDEFGH#s=SECRET`.
 */

export const INVITE_SECRET_KEY = "s";

/** the alphabet of the room codes, without 0 O 1 I, 32 characters so a random byte maps to one with no bias */
const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A room code of 8 characters from the crypto generator, for the transports that have no server to make it. */
export function newRoomCode(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (b) => ROOM_CODE_CHARS[b % ROOM_CODE_CHARS.length]).join("");
}

/** 16 random bytes from the crypto generator, as 22 URL safe characters */
export function newInviteSecret(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function isInviteSecret(value: unknown): value is string {
    return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

/** What the signaling server gets instead of the secret: 64 hex characters, no way back to the secret */
export function inviteAuth(secret: string): string {
    return sha256Hex(`surviv-arena-invite-v1:${secret}`);
}

/** The `#...` of the invite link */
export function inviteHash(secret: string): string {
    return `#${INVITE_SECRET_KEY}=${secret}`;
}

/** The secret in the `#` part of a page address, if there is a good one */
export function secretFromHash(hash: string): string | undefined {
    const secret = new URLSearchParams(hash.replace(/^#/, "")).get(INVITE_SECRET_KEY);
    return isInviteSecret(secret) ? secret : undefined;
}

/**
 * What a player typed or pasted to join: an invite link (`?arena=CODE#s=SECRET`) or just a room
 * code. The room code is upper case, and the secret is only there when the link has it.
 */
export function parseInvite(text: string, inviteParam = "arena"): { room: string; secret?: string } | undefined {
    const value = text.trim();
    if (/^[A-Za-z0-9]{4,12}$/.test(value)) return { room: value.toUpperCase() };
    try {
        const url = new URL(value);
        const room = url.searchParams.get(inviteParam)?.trim().toUpperCase();
        if (!room || !/^[A-Z0-9]{4,12}$/.test(room)) return undefined;
        return { room, secret: secretFromHash(url.hash) };
    } catch {
        return undefined;
    }
}

/** The version of this client: the commit it was built from, so two builds of the same commit agree */
export function arenaVersion(): string {
    return (typeof GIT_VERSION === "string" && GIT_VERSION !== "Unknown" ? GIT_VERSION : "dev").slice(0, 8);
}

/** A warning for the player when the other side runs another version, nothing when they match or it is unknown */
export function versionWarning(mine: string, theirs: unknown, who: string): string | undefined {
    if (typeof theirs !== "string" || !theirs || theirs === mine) return undefined;
    return `${who} runs another version of the game (${
        theirs.slice(0, 16)
    }, yours is ${mine}). Reload the page, or the match may not work`;
}
