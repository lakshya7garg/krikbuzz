import { Schema, model, type Document, type Types } from 'mongoose';

export type UserRole = 'fan' | 'admin';

export interface IUser {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

export interface UserDocument extends IUser, Document {
  _id: Types.ObjectId;
}

const userSchema = new Schema<UserDocument>(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 60,
    },
    role: {
      type: String,
      enum: ['fan', 'admin'],
      default: 'fan',
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    versionKey: false,
  },
);

userSchema.index({ email: 1 }, { unique: true });

export const User = model<UserDocument>('User', userSchema, 'users');
