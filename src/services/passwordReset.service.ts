import crypto, { randomUUID } from "crypto";
import bcrypt from "bcryptjs";
import User from "../modals/user.modal";
import PasswordReset from "../modals/passwordReset.model";
import { sendPasswordResetOtpEmail } from "./email.service";
import { isValidEmailFormat, normalizeEmail } from "./emailVerification.service";

export const OTP_EXPIRY_MINUTES = 5;
export const OTP_EXPIRY_MS = OTP_EXPIRY_MINUTES * 60 * 1000;
export const RESET_TOKEN_EXPIRY_MINUTES = 10;
export const RESET_TOKEN_EXPIRY_MS = RESET_TOKEN_EXPIRY_MINUTES * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_OTP_ATTEMPTS = 5;
export const MIN_PASSWORD_LENGTH = 8;

const GENERIC_OTP_RESPONSE =
  "If an eligible account exists with this email, a verification code will be sent.";

// Sliding-window in-memory rate limiters (apply even for non-existent emails)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_EMAIL = 5;
const MAX_REQUESTS_PER_IP = 15;
export const MAX_RATE_LIMIT_ENTRIES = 10000;
const emailRateMap = new Map<string, number[]>();
const ipRateMap = new Map<string, number[]>();

export const pruneRateLimitMap = (
  map: Map<string, number[]>,
  now: number = Date.now(),
  windowMs: number = RATE_WINDOW_MS,
): number => {
  let removedKeys = 0;
  for (const [k, timestamps] of map.entries()) {
    const active = timestamps.filter(ts => now - ts < windowMs);
    if (active.length === 0) {
      map.delete(k);
      removedKeys += 1;
    } else if (active.length !== timestamps.length) {
      map.set(k, active);
    }
  }
  return removedKeys;
};

const checkRateLimit = (
  map: Map<string, number[]>,
  key: string,
  maxHits: number,
  windowMs: number = RATE_WINDOW_MS,
  maxEntries: number = MAX_RATE_LIMIT_ENTRIES,
): boolean => {
  const now = Date.now();
  // Opportunistic cleanup prevents unbounded stale-key retention without background timers
  pruneRateLimitMap(map, now, windowMs);

  const existing = map.get(key);
  if (existing) {
    if (existing.length >= maxHits) {
      return false;
    }
    existing.push(now);
    map.set(key, existing);
    return true;
  }

  // Strict memory bound: never evict active entries; reject new keys when full
  if (map.size >= maxEntries) {
    return false;
  }

  map.set(key, [now]);
  return true;
};

export const _rateLimiterInternals = {
  emailRateMap,
  ipRateMap,
  checkRateLimit,
  RATE_WINDOW_MS,
  MAX_REQUESTS_PER_EMAIL,
  MAX_REQUESTS_PER_IP,
  MAX_RATE_LIMIT_ENTRIES,
};

export const MIN_HMAC_SECRET_BYTES = 32;

const getHmacSecret = (): string => {
  const raw = (process.env.PASSWORD_RESET_HMAC_SECRET || "").trim();
  if (!raw) {
    throw new Error(
      "PASSWORD_RESET_HMAC_SECRET is not configured. Password reset service is disabled.",
    );
  }

  const isHex = /^[0-9a-fA-F]+$/.test(raw) && raw.length % 2 === 0;
  const byteLength = isHex
    ? Buffer.from(raw, "hex").length
    : Buffer.byteLength(raw, "utf8");

  if (byteLength < MIN_HMAC_SECRET_BYTES) {
    throw new Error(
      `PASSWORD_RESET_HMAC_SECRET must contain at least ${MIN_HMAC_SECRET_BYTES} bytes of secret material.`,
    );
  }

  return raw;
};

export const assertPasswordResetSecretConfigured = (): void => {
  getHmacSecret();
};

export const generateResetOtp = (): string => {
  return String(crypto.randomInt(100000, 1000000));
};

export const hashResetOtp = (
  userId: string,
  email: string,
  userType: string,
  otp: string,
): string => {
  return crypto
    .createHmac("sha256", getHmacSecret())
    .update(`otp:${userId}:${email}:${userType}:${otp}`)
    .digest("hex");
};

export const hashResetToken = (token: string): string => {
  return crypto
    .createHmac("sha256", getHmacSecret())
    .update(`token:${token}`)
    .digest("hex");
};

const safeEqualHex = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

export class PasswordResetService {
  /**
   * Step 1: Request OTP for a verified email address.
   * Always returns a generic response to prevent account enumeration.
   */
  public async requestOtp(rawEmail: unknown, clientIp: string = "unknown") {
    try {
      // Fail closed before processing if HMAC secret is missing or too short
      assertPasswordResetSecretConfigured();

      const email = normalizeEmail(rawEmail);
      if (!isValidEmailFormat(email)) {
        return {
          status: 400,
          success: false,
          message: "Please enter a valid email address.",
        };
      }

      const ipAllowed = checkRateLimit(ipRateMap, clientIp, MAX_REQUESTS_PER_IP);
      const emailAllowed = checkRateLimit(emailRateMap, email, MAX_REQUESTS_PER_EMAIL);
      if (!ipAllowed || !emailAllowed) {
        return {
          status: 429,
          success: false,
          message: "Too many OTP requests. Please wait a few minutes and try again.",
        };
      }

      // Find eligible, non-deleted, active account with a VERIFIED email
      const user = await User.findOne({
        email,
        emailVerified: true,
        isDeleted: false,
        isActive: { $ne: false },
      })
        .select(["_id", "email", "userType", "emailVerified", "isActive"])
        .lean();

      if (!user) {
        // Generic success prevents revealing whether email exists or is verified
        return {
          status: 200,
          success: true,
          message: GENERIC_OTP_RESPONSE,
        };
      }

      // Enforce 60-second resend cooldown per account
      const latest = await PasswordReset.findOne({ userId: String(user._id) })
        .sort({ createdAt: -1 })
        .select(["resendAvailableAt"])
        .lean();

      if (
        latest &&
        latest.resendAvailableAt &&
        new Date(latest.resendAvailableAt).getTime() > Date.now()
      ) {
        // Still return generic response without leaking account existence
        return {
          status: 200,
          success: true,
          message: GENERIC_OTP_RESPONSE,
        };
      }

      // Invalidate any previous active reset requests for this account
      await PasswordReset.updateMany(
        { userId: String(user._id), used: false },
        { $set: { used: true } },
      );

      const otp = generateResetOtp();
      const now = Date.now();
      const otpExpiresAt = new Date(now + OTP_EXPIRY_MS);
      const resendAvailableAt = new Date(now + RESEND_COOLDOWN_MS);
      const otpHash = hashResetOtp(String(user._id), email, user.userType, otp);

      const record = await PasswordReset.create({
        _id: `PWRT-${randomUUID()}`,
        userId: String(user._id),
        email,
        userType: user.userType,
        otpHash,
        otpExpiresAt,
        attempts: 0,
        resendAvailableAt,
        otpVerified: false,
        used: false,
      });

      const mailResult = await sendPasswordResetOtpEmail(email, otp, OTP_EXPIRY_MINUTES);
      if (!mailResult.ok) {
        // Never leave a valid OTP active if email delivery failed
        await PasswordReset.updateOne({ _id: record._id }, { $set: { used: true } });
        return {
          status: 200,
          success: true,
          message: GENERIC_OTP_RESPONSE,
        };
      }

      return {
        status: 200,
        success: true,
        message: GENERIC_OTP_RESPONSE,
      };
    } catch {
      return {
        status: 500,
        success: false,
        message: "Unable to process password reset request right now.",
      };
    }
  }

  /**
   * Step 2: Verify 6-digit OTP and issue a short-lived, single-use reset token.
   */
  public async verifyOtp(rawEmail: unknown, rawOtp: unknown) {
    try {
      // Fail closed before processing if HMAC secret is missing or too short
      assertPasswordResetSecretConfigured();

      const email = normalizeEmail(rawEmail);
      const otp = typeof rawOtp === "string" ? rawOtp.trim() : "";

      if (!isValidEmailFormat(email) || !/^\d{6}$/.test(otp)) {
        return {
          status: 400,
          success: false,
          message: "Please enter a valid email address and 6-digit OTP.",
        };
      }

      const record = await PasswordReset.findOne({
        email,
        used: false,
        otpVerified: false,
      }).sort({ createdAt: -1 });

      if (!record) {
        return {
          status: 400,
          success: false,
          message: "Invalid or expired OTP. Please request a new code.",
        };
      }

      // Verify exact account still exists and is eligible
      const user = await User.findOne({
        _id: record.userId,
        email: record.email,
        userType: record.userType,
        emailVerified: true,
        isDeleted: false,
        isActive: { $ne: false },
      })
        .select(["_id"])
        .lean();

      if (!user) {
        await PasswordReset.updateOne(
          { _id: record._id, used: false, otpVerified: false },
          { $set: { used: true } },
        );
        return {
          status: 400,
          success: false,
          message: "Invalid or expired OTP. Please request a new code.",
        };
      }

      // Enforce expiry in application logic
      if (new Date(record.otpExpiresAt).getTime() <= Date.now()) {
        await PasswordReset.updateOne(
          { _id: record._id, used: false, otpVerified: false },
          { $set: { used: true } },
        );
        return {
          status: 400,
          success: false,
          message: "OTP has expired. Please request a new code.",
        };
      }

      if (record.attempts >= MAX_OTP_ATTEMPTS) {
        await PasswordReset.updateOne(
          { _id: record._id, used: false, otpVerified: false },
          { $set: { used: true } },
        );
        return {
          status: 429,
          success: false,
          message: "Too many incorrect attempts. Please request a new OTP.",
        };
      }

      const expectedHash = hashResetOtp(record.userId, record.email, record.userType, otp);
      const isMatch = safeEqualHex(expectedHash, record.otpHash);

      if (!isMatch) {
        const updated = await PasswordReset.findOneAndUpdate(
          {
            _id: record._id,
            used: false,
            otpVerified: false,
            attempts: { $lt: MAX_OTP_ATTEMPTS },
            otpExpiresAt: { $gt: new Date() },
          },
          { $inc: { attempts: 1 } },
          { new: true },
        ).lean();

        if (!updated) {
          // Do NOT unconditionally invalidate — a concurrent valid verification may have succeeded
          await PasswordReset.updateOne(
            {
              _id: record._id,
              used: false,
              otpVerified: false,
              $or: [
                { attempts: { $gte: MAX_OTP_ATTEMPTS } },
                { otpExpiresAt: { $lte: new Date() } },
              ],
            },
            { $set: { used: true } },
          );
          return {
            status: 400,
            success: false,
            message: "Invalid or expired OTP. Please request a new code.",
          };
        }

        if (updated.attempts >= MAX_OTP_ATTEMPTS) {
          await PasswordReset.updateOne(
            { _id: record._id, used: false, otpVerified: false },
            { $set: { used: true } },
          );
          return {
            status: 429,
            success: false,
            message: "Too many incorrect attempts. Please request a new OTP.",
          };
        }

        return {
          status: 400,
          success: false,
          message: "Invalid OTP. Please check the code and try again.",
        };
      }

      // Issue high-entropy single-use reset token and atomically consume the OTP
      const resetToken = crypto.randomBytes(32).toString("hex");
      const resetTokenHash = hashResetToken(resetToken);
      const resetTokenExpiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_MS);

      const consumed = await PasswordReset.findOneAndUpdate(
        {
          _id: record._id,
          used: false,
          otpVerified: false,
          attempts: { $lt: MAX_OTP_ATTEMPTS },
          otpExpiresAt: { $gt: new Date() },
        },
        {
          $set: {
            otpVerified: true,
            resetTokenHash,
            resetTokenExpiresAt,
          },
        },
        { new: true },
      );

      if (!consumed) {
        return {
          status: 400,
          success: false,
          message: "OTP is no longer valid. Please request a new code.",
        };
      }

      return {
        status: 200,
        success: true,
        message: "OTP verified successfully. You may now reset your password.",
        resetToken,
        resetTokenExpiresAt,
      };
    } catch {
      return {
        status: 500,
        success: false,
        message: "Unable to verify OTP right now.",
      };
    }
  }

  /**
   * Step 3: Reset password using the single-use reset token.
   * Atomically consumes token, updates password, and increments tokenVersion to invalidate old JWTs.
   */
  public async resetPassword(
    rawToken: unknown,
    rawNewPassword: unknown,
    rawConfirmPassword: unknown,
  ) {
    try {
      // Fail closed before processing if HMAC secret is missing or too short
      assertPasswordResetSecretConfigured();

      const resetToken = typeof rawToken === "string" ? rawToken.trim() : "";
      const newPassword = typeof rawNewPassword === "string" ? rawNewPassword : "";
      const confirmPassword = typeof rawConfirmPassword === "string" ? rawConfirmPassword : "";

      if (!resetToken) {
        return {
          status: 400,
          success: false,
          message: "Reset token is required.",
        };
      }

      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return {
          status: 400,
          success: false,
          message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
        };
      }

      if (newPassword !== confirmPassword) {
        return {
          status: 400,
          success: false,
          message: "New password and confirm password do not match.",
        };
      }

      const tokenHash = hashResetToken(resetToken);
      const now = new Date();

      // Atomic conditional consumption prevents concurrent double-use of the same reset token
      const record = await PasswordReset.findOneAndUpdate(
        {
          resetTokenHash: tokenHash,
          otpVerified: true,
          used: false,
          resetTokenExpiresAt: { $gt: now },
        },
        { $set: { used: true } },
        { new: true },
      );

      if (!record) {
        return {
          status: 400,
          success: false,
          message: "Invalid or expired reset token. Please restart password recovery.",
        };
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);

      // Update password AND atomically increment tokenVersion to invalidate all existing JWT sessions
      const updatedUser = await User.findOneAndUpdate(
        {
          _id: record.userId,
          email: record.email,
          userType: record.userType,
          isDeleted: false,
          isActive: { $ne: false },
        },
        {
          $set: { password: hashedPassword },
          $inc: { tokenVersion: 1 },
        },
        { new: true },
      )
        .select(["_id"])
        .lean();

      if (!updatedUser) {
        return {
          status: 400,
          success: false,
          message: "Account is no longer eligible for password reset.",
        };
      }

      // Invalidate any other active reset records for this account
      await PasswordReset.updateMany(
        { userId: record.userId, used: false },
        { $set: { used: true } },
      );

      return {
        status: 200,
        success: true,
        message: "Password reset successfully. Please log in with your new password.",
      };
    } catch {
      return {
        status: 500,
        success: false,
        message: "Unable to reset password right now.",
      };
    }
  }
}
