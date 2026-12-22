import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '../models/User.js';
import { HttpError } from './errorHandler.js';

export interface AuthUser {
  id: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface JwtPayloadShape {
  sub?: unknown;
  role?: unknown;
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'fan' || value === 'admin';
}

export function createRequireAuth(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization header.'));
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new HttpError(401, 'UNAUTHORIZED', 'Bearer token is required.'));
      return;
    }

    try {
      const decoded = jwt.verify(token, jwtSecret) as JwtPayloadShape;
      if (typeof decoded.sub !== 'string' || !decoded.sub || !isValidRole(decoded.role)) {
        next(new HttpError(401, 'INVALID_TOKEN', 'Authentication token is invalid.'));
        return;
      }

      req.user = { id: decoded.sub, role: decoded.role };
      next();
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        next(new HttpError(401, 'TOKEN_EXPIRED', 'Authentication token has expired.'));
        return;
      }
      next(new HttpError(401, 'INVALID_TOKEN', 'Authentication token is invalid.'));
    }
  };
}

export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new HttpError(401, 'UNAUTHORIZED', 'Authentication is required.'));
      return;
    }

    if (req.user.role !== role) {
      next(new HttpError(403, 'FORBIDDEN', `Role '${role}' is required for this action.`));
      return;
    }

    next();
  };
}
