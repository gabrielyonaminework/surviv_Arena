import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
    arenaVersion,
    inviteAuth,
    inviteHash,
    isInviteSecret,
    newInviteSecret,
    parseInvite,
    secretFromHash,
    versionWarning,
} from "../../client/src/arena/signal/arenaInvite.ts";
import { sha256Hex } from "../../client/src/arena/signal/sha256.ts";

describe("sha256Hex", () => {
    test("matches the sha-256 of node on short, block sized and long texts", () => {
        const texts = [
            "",
            "abc",
            "a".repeat(55),
            "a".repeat(56),
            "a".repeat(63),
            "a".repeat(64),
            "a".repeat(1000),
            "áéí ✓ 🎮",
        ];
        for (const text of texts) {
            expect(sha256Hex(text)).toBe(createHash("sha256").update(text).digest("hex"));
        }
    });
});

describe("invite secret", () => {
    test("a new secret is long, random and URL safe", () => {
        const secrets = new Set(Array.from({ length: 50 }, newInviteSecret));
        expect(secrets.size).toBe(50);
        for (const secret of secrets) {
            expect(secret).toMatch(/^[A-Za-z0-9_-]{22}$/);
            expect(isInviteSecret(secret)).toBe(true);
        }
        expect(isInviteSecret("short")).toBe(false);
        expect(isInviteSecret(undefined)).toBe(false);
    });

    test("the server gets a hash that is the same for the same secret and does not contain it", () => {
        const secret = newInviteSecret();
        expect(inviteAuth(secret)).toMatch(/^[0-9a-f]{64}$/);
        expect(inviteAuth(secret)).toBe(inviteAuth(secret));
        expect(inviteAuth(secret)).not.toBe(inviteAuth(newInviteSecret()));
        expect(inviteAuth(secret)).not.toContain(secret);
    });

    test("the secret travels in the # part of the link and comes back from it", () => {
        const secret = newInviteSecret();
        expect(secretFromHash(inviteHash(secret))).toBe(secret);
        expect(secretFromHash("")).toBeUndefined();
        expect(secretFromHash("#s=short")).toBeUndefined();
        expect(secretFromHash("#other=" + secret)).toBeUndefined();
    });
});

describe("parseInvite", () => {
    const secret = "abcdefghijklmnopqrstuv";

    test("reads a link with the secret", () => {
        expect(parseInvite(`https://site.example/?arena=abcd2345#s=${secret}`)).toEqual({ room: "ABCD2345", secret });
        expect(parseInvite(`  http://127.0.0.1:3000/?arena=ABCD2345&signal=worker#s=${secret}  `)).toEqual({
            room: "ABCD2345",
            secret,
        });
    });

    test("a link with no secret, and a bare room code, have none", () => {
        expect(parseInvite("https://site.example/?arena=ABCD2345")).toEqual({ room: "ABCD2345", secret: undefined });
        expect(parseInvite("abcd2345")).toEqual({ room: "ABCD2345" });
    });

    test("anything else is not an invite", () => {
        for (const text of ["", "hello world", "https://site.example/", "https://site.example/?arena=!!", "x"]) {
            expect(parseInvite(text)).toBeUndefined();
        }
    });
});

describe("version check", () => {
    test("the version is the start of the commit, or dev when the build has none", () => {
        expect(arenaVersion()).toBe("dev");
    });

    test("only another version is a warning", () => {
        expect(versionWarning("abc12345", "abc12345", "The host")).toBeUndefined();
        expect(versionWarning("abc12345", undefined, "The host")).toBeUndefined();
        expect(versionWarning("abc12345", "", "The host")).toBeUndefined();
        const warning = versionWarning("abc12345", "def67890", "The host");
        expect(warning).toContain("The host runs another version");
        expect(warning).toContain("def67890");
        expect(warning).toContain("abc12345");
    });
});
