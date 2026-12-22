import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { HttpError } from '../middleware/errorHandler.js';
import { User, type UserDocument, type UserRole } from '../models/User.js';

const BCRYPT_ROUNDS = 10;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
}

export function toPublicUser(user: Pick<UserDocument, '_id' | 'email' | 'name' | 'role'>): PublicUser {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function signAuthToken(user: Pick<UserDocument, '_id' | 'role'>, config: AuthConfig): string {
  const options: SignOptions = {
    expiresIn: config.jwtExpiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign({ sub: user._id.toString(), role: user.role }, config.jwtSecret, options);
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export async function signupUser(
  input: { email: string; password: string; name: string },
  config: AuthConfig,
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  try {
    // Role is hardcoded to 'fan' regardless of any extra client field
    const user = await User.create({
      email,
      passwordHash,
      name,
      role: 'fan',
    });

    const token = signAuthToken(user, config);
    return { token, user: toPublicUser(user) };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new HttpError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }
    throw err;
  }
}

export async function loginUser(
  input: { email: string; password: string },
  config: AuthConfig,
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const matches = await bcrypt.compare(input.password, user.passwordHash);
  if (!matches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const token = signAuthToken(user, config);
  return { token, user: toPublicUser(user) };
}

export async function getUserProfile(userId: string): Promise<PublicUser> {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new HttpError(401, 'UNAUTHORIZED', 'User account no longer exists.');
  }
  return toPublicUser(user);
}

export async function seedAdminFromEnv(adminEmail: string, adminPassword: string): Promise<void> {
  const email = normalizeEmail(adminEmail);
  const existing = await User.findOne({ email });

  if (existing) {
    if (existing.role !== 'admin') {
      existing.role = 'admin';
      await existing.save();
      console.log(`[auth] Promoted existing admin account: ${email}`);
    } else {
      console.log(`[auth] Admin account ready: ${email}`);
    }
    return;
  }

  const passwordHash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS);
  try {
    await User.create({
      email,
      passwordHash,
      name: 'Admin',
      role: 'admin',
    });
    console.log(`[auth] Seeded admin account: ${email}`);
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
  }
}
