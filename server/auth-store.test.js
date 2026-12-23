import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthStore } from "./auth-store.js";

test("register, login, and session revocation work without storing plaintext passwords", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-auth-"));
  const file = join(directory, "auth.json");
  try {
    const auth = createAuthStore(file);
    await auth.init();
    const registered = await auth.register("USER@example.com", "correct-horse-battery-42");
    assert.equal(registered.user.email, "user@example.com");
    assert.equal((await auth.register("user@example.com", "another-secure-password")).error !== undefined, true);
    assert.equal((await auth.login("user@example.com", "wrong-password")).error !== undefined, true);
    const loggedIn = await auth.login("USER@example.com", "correct-horse-battery-42");
    assert.equal(loggedIn.user.id, registered.user.id);
    const token = await auth.createSession(registered.user.id);
    assert.equal(auth.getUserForToken(token).id, registered.user.id);
    await auth.revokeSession(token);
    assert.equal(auth.getUserForToken(token), null);
    const persisted = JSON.parse(await (await import("node:fs/promises")).readFile(file, "utf8"));
    assert.equal("password" in persisted.users[0], false);
    assert.equal(persisted.users[0].passwordHash.length, 128);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects weak passwords and malformed email addresses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-auth-"));
  try {
    const auth = createAuthStore(join(directory, "auth.json"));
    await auth.init();
    assert.ok((await auth.register("bad-email", "correct-horse-battery-42")).error);
    assert.ok((await auth.register("valid@example.com", "short")).error);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("rejects sessions for unknown users", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-auth-"));
  try {
    const auth = createAuthStore(join(directory, "auth.json"));
    await auth.init();
    await assert.rejects(() => auth.createSession("missing-user"), /unknown user/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("recovers persistence queue after a failed registration write", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-auth-"));
  const file = join(directory, "auth.json");
  try {
    const auth = createAuthStore(file);
    await auth.init();
    await rm(file);
    await mkdir(file);
    await assert.rejects(
      () => auth.register("retry@example.com", "correct-horse-battery-42")
    );
    await rm(file, { recursive: true });
    const retry = await auth.register("retry@example.com", "correct-horse-battery-42");
    assert.equal(retry.user.email, "retry@example.com");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
