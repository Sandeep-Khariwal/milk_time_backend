import { model, Schema } from "mongoose";

export interface EmailVerificationDocument {
  _id: string;
  userId: string;
  email: string;
  verificationCodeHash: string;
  expiresAt: Date;
  attempts: number;
  resendAvailableAt: Date;
  used: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const emailVerificationSchema = new Schema<EmailVerificationDocument>(
  {
    _id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, ref: "user", index: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    verificationCodeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    resendAvailableAt: { type: Date, required: true },
    used: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

// MongoDB TTL index for automatic background cleanup of expired records.
// Application logic MUST still explicitly check expiresAt.
emailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default model<EmailVerificationDocument>(
  "emailVerification",
  emailVerificationSchema,
);
