import { model, Schema } from "mongoose";

export interface PasswordResetDocument {
  _id: string;
  userId: string;
  email: string;
  userType: string;
  otpHash: string;
  otpExpiresAt: Date;
  attempts: number;
  resendAvailableAt: Date;
  otpVerified: boolean;
  resetTokenHash?: string;
  resetTokenExpiresAt?: Date;
  used: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const passwordResetSchema = new Schema<PasswordResetDocument>(
  {
    _id: { type: String, required: true, unique: true },
    userId: { type: String, required: true, ref: "user", index: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    userType: { type: String, required: true },
    otpHash: { type: String, required: true },
    otpExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    resendAvailableAt: { type: Date, required: true },
    otpVerified: { type: Boolean, default: false },
    resetTokenHash: { type: String, default: "" },
    resetTokenExpiresAt: { type: Date },
    used: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

// Background TTL cleanup 1 hour after OTP expiry (app logic enforces exact expiry)
passwordResetSchema.index({ otpExpiresAt: 1 }, { expireAfterSeconds: 3600 });
passwordResetSchema.index({ resetTokenHash: 1 });

export default model<PasswordResetDocument>("passwordReset", passwordResetSchema);
