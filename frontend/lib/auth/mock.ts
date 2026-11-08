import type { AuthUser } from "@/lib/types";
import { AuthError, type AuthClient, type SignInInput, type SignUpInput } from "@/lib/auth/client";

/**
 * Demo authentication adapter.
 *
 * Everything lives in this browser's localStorage. Passwords are hashed with
 * SHA-256 + a random salt so no plaintext is written, but this is explicitly
 * NOT production security: there is no server, no rate limiting and no
 * verification. Swap `NEXT_PUBLIC_AUTH_MODE=http` for the FastAPI adapter.
 */

const USERS_KEY = "cgso.users.v2";
const SESSION_KEY = "cgso.session.v2";

const DAY = 24 * 60 * 60 * 1000;

export const DEMO_EMAIL = "demo@cgsorag.dev";
export const DEMO_PASSWORD = "demo1234";

interface StoredUser {
  id: string;
  name: string;
  email: string;
  salt: string;
  hash: string;
  createdAt: string;
}

interface StoredSession {
  user: AuthUser;
  expiresAt: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function hasStorage(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}

function read<T>(key: string): T | null {
  if (!hasStorage()) return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  if (!hasStorage()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked — the caller still gets an in-memory session.
  }
}

function remove(key: string): void {
  if (!hasStorage()) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** FNV-1a fallback for contexts without SubtleCrypto (plain http on a LAN IP). */
function fallbackHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const value = `${salt}:${password}`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return fallbackHash(value);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function displayName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

function readUsers(): StoredUser[] {
  const users = read<StoredUser[]>(USERS_KEY);
  return Array.isArray(users) ? users : [];
}

function toAuthUser(user: StoredUser): AuthUser {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt };
}

function startSession(user: AuthUser, remember: boolean): void {
  const session: StoredSession = {
    user,
    expiresAt: Date.now() + (remember ? 30 * DAY : DAY),
  };
  write(SESSION_KEY, session);
}

async function createUser(input: SignUpInput): Promise<StoredUser> {
  const email = normalizeEmail(input.email);

  if (readUsers().some((user) => user.email === email)) {
    throw new AuthError("An account with this email already exists.", "email");
  }

  const salt = randomSalt();
  const user: StoredUser = {
    id: randomId(),
    name: displayName(input.name),
    email,
    salt,
    hash: await hashPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };

  write(USERS_KEY, [...readUsers(), user]);
  return user;
}

async function ensureDemoUser(): Promise<StoredUser> {
  const existing = readUsers().find((user) => user.email === DEMO_EMAIL);
  if (existing) return existing;

  const salt = randomSalt();
  const demo: StoredUser = {
    id: "demo-user",
    name: "Demo Researcher",
    email: DEMO_EMAIL,
    salt,
    hash: await hashPassword(DEMO_PASSWORD, salt),
    createdAt: new Date().toISOString(),
  };

  write(USERS_KEY, [...readUsers(), demo]);
  return demo;
}

export const mockAuthClient: AuthClient = {
  async signUp(input) {
    await sleep(420);
    const user = await createUser(input);
    const authUser = toAuthUser(user);
    startSession(authUser, true);
    return authUser;
  },

  async signIn(input: SignInInput) {
    await sleep(420);
    const email = normalizeEmail(input.email);
    const user = readUsers().find((candidate) => candidate.email === email);

    if (!user) {
      throw new AuthError("Email or password is incorrect.", "form");
    }

    const hash = await hashPassword(input.password, user.salt);
    if (hash !== user.hash) {
      throw new AuthError("Email or password is incorrect.", "form");
    }

    const authUser = toAuthUser(user);
    startSession(authUser, input.remember ?? false);
    return authUser;
  },

  async signOut() {
    await sleep(120);
    remove(SESSION_KEY);
  },

  async getSession() {
    const session = read<StoredSession>(SESSION_KEY);
    if (!session) return null;
    if (!session.user?.email || typeof session.expiresAt !== "number") {
      remove(SESSION_KEY);
      return null;
    }
    if (Date.now() > session.expiresAt) {
      remove(SESSION_KEY);
      return null;
    }
    return session.user;
  },

  async requestPasswordReset() {
    await sleep(420);
    // Always resolves: the UI shows a neutral confirmation either way.
  },

  async signInAsDemo() {
    const demo = await ensureDemoUser();
    const authUser = toAuthUser(demo);
    startSession(authUser, true);
    return authUser;
  },
};
