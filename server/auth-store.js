import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const scrypt = promisify(scryptCallback);
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function createAuthStore(filePath = process.env.AUTH_STORE_PATH || new URL("../data/auth.json", import.meta.url)) {
  const target = filePath instanceof URL ? filePath : String(filePath);
  let users = [];
  let sessions = [];
  let queue = Promise.resolve();
  let registrationQueue = Promise.resolve();

  async function persist() {
    const directory = target instanceof URL ? new URL(".", target) : dirname(target);
    const temporary = target instanceof URL ? new URL(`./auth.${randomUUID()}.tmp`, target) : `${target}.${randomUUID()}.tmp`;
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, JSON.stringify({ users, sessions }, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  async function save() {
    const operation = queue.then(persist);
    // A failed disk write must not permanently poison later persistence attempts.
    queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function init() {
    try {
      const parsed = JSON.parse(await readFile(target, "utf8"));
      if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.sessions)) throw new Error("Auth store has invalid format.");
      users = parsed.users;
      sessions = parsed.sessions;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await persist();
    }
  }

  async function passwordHash(password, salt) {
    return (await scrypt(password, salt, 64)).toString("hex");
  }

  function register(emailInput, password) {
    // Serialize registrations so concurrent requests cannot create duplicate accounts.
    const operation = registrationQueue.then(async () => {
      const email = typeof emailInput === "string" ? emailInput.trim().toLowerCase() : "";
      if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Enter a valid email address." };
      if (typeof password !== "string" || password.length < 12 || password.length > 128) {
        return { error: "Password must contain 12–128 characters." };
      }
      if (users.some((user) => user.email === email)) return { error: "An account with this email already exists." };
      const salt = randomBytes(16).toString("hex");
      const user = { id: randomUUID(), email, salt, passwordHash: await passwordHash(password, salt), createdAt: new Date().toISOString() };
      users.push(user);
      try {
        await save();
      } catch (error) {
        users = users.filter((item) => item.id !== user.id);
        throw error;
      }
      return { user: { id: user.id, email: user.email } };
    });
    registrationQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async function login(emailInput, password) {
    const email = typeof emailInput === "string" ? emailInput.trim().toLowerCase() : "";
    const user = users.find((item) => item.email === email);
    if (!user || typeof password !== "string") return { error: "Email or password is incorrect." };
    const actual = Buffer.from(await passwordHash(password, user.salt), "hex");
    const expected = Buffer.from(user.passwordHash, "hex");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return { error: "Email or password is incorrect." };
    return { user: { id: user.id, email: user.email } };
  }

  async function createSession(userId) {
    if (!users.some((user) => user.id === userId)) {
      throw new Error("Cannot create a session for an unknown user.");
    }
    const token = randomBytes(32).toString("base64url");
    sessions = sessions.filter((session) => session.expiresAt > Date.now());
    const session = { tokenHash: digest(token), userId, expiresAt: Date.now() + SESSION_TTL_MS };
    sessions.push(session);
    try {
      await save();
    } catch (error) {
      sessions = sessions.filter((item) => item !== session);
      throw error;
    }
    return token;
  }

  function getUserForToken(token) {
    if (!token || typeof token !== "string") return null;
    const session = sessions.find((item) => item.tokenHash === digest(token) && item.expiresAt > Date.now());
    const user = session && users.find((item) => item.id === session.userId);
    return user ? { id: user.id, email: user.email } : null;
  }

  async function revokeSession(token) {
    if (!token) return;
    const hash = digest(token);
    sessions = sessions.filter((session) => session.tokenHash !== hash);
    await save();
  }

  return { init, register, login, createSession, getUserForToken, revokeSession };
}
