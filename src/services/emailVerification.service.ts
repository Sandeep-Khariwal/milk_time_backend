import crypto, { randomUUID } from "crypto";
import User from "../modals/user.modal";
import EmailVerification from "../modals/emailVerification.model";
import { sendEmailVerificationCode } from "./email.service";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const CODE_EXPIRY_MINUTES = 5;
export const CODE_EXPIRY_MS = CODE_EXPIRY_MINUTES * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_VERIFICATION_ATTEMPTS = 5;

export const normalizeEmail = (raw: unknown): string => {
  if (typeof raw !== "string") return "";
  return raw.trim().toLowerCase();
};

export const isValidEmailFormat = (email: string): boolean => {
  return email.length > 0 && email.length <= 254 && EMAIL_REGEX.test(email);
};

export const generateSixDigitCode = (): string => {
  return String(crypto.randomInt(100000, 1000000));
};

export const hashVerificationCode = (userId: string, email: string, code: string): string => {
  const secret = process.env.TOKEN_SECRET || "milkbook-verification-fallback-key";
  return crypto
    .createHmac("sha256", secret)
    .update(`${userId}:${email}:${code}`)
    .digest("hex");
};

const safeEqualHex = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

export class EmailVerificationService {
  private async issueAndSendCode(userId: string, email: string) {
    // Invalidate any previous active verification codes for this user
    await EmailVerification.updateMany(
      { userId, used: false },
      { $set: { used: true } },
    );

    const code = generateSixDigitCode();
    const now = Date.now();
    const expiresAt = new Date(now + CODE_EXPIRY_MS);
    const resendAvailableAt = new Date(now + RESEND_COOLDOWN_MS);
    const verificationCodeHash = hashVerificationCode(userId, email, code);

    const record = await EmailVerification.create({
      _id: `EMVF-${randomUUID()}`,
      userId,
      email,
      verificationCodeHash,
      expiresAt,
      attempts: 0,
      resendAvailableAt,
      used: false,
    });

    const mailResult = await sendEmailVerificationCode(email, code, CODE_EXPIRY_MINUTES);
    if (!mailResult.ok) {
      // Mark unusable if delivery failed so user cannot verify an undelivered code
      await EmailVerification.updateOne({ _id: record._id }, { $set: { used: true } });
      return {
        ok: false,
        status: 503,
        message: mailResult.error || "Unable to send verification email.",
      };
    }

    return {
      ok: true,
      expiresAt,
      resendAvailableAt,
    };
  }

  public async registerOrUpdateEmail(userId: string, rawEmail: unknown) {
    try {
      const email = normalizeEmail(rawEmail);
      if (!isValidEmailFormat(email)) {
        return { status: 400, message: "Please enter a valid email address." };
      }

      const user = await User.findOne({ _id: userId, isDeleted: false }).select([
        "_id",
        "email",
        "emailVerified",
        "name",
        "userType",
      ]);
      if (!user) {
        return { status: 404, message: "User account not found." };
      }

      // Check uniqueness across other non-deleted/existing accounts
      const existingWithEmail = await User.findOne({
        email,
        _id: { $ne: userId },
      })
        .select(["_id"])
        .lean();

      if (existingWithEmail) {
        return {
          status: 409,
          message: "This email address is already registered to another account.",
        };
      }

      // Check resend cooldown if requesting again for the same unverified pending email
      const latestActive = await EmailVerification.findOne({
        userId,
        email,
        used: false,
      })
        .sort({ createdAt: -1 })
        .select(["resendAvailableAt"])
        .lean();

      if (
        latestActive &&
        latestActive.resendAvailableAt &&
        new Date(latestActive.resendAvailableAt).getTime() > Date.now()
      ) {
        const waitSec = Math.ceil(
          (new Date(latestActive.resendAvailableAt).getTime() - Date.now()) / 1000,
        );
        return {
          status: 429,
          message: `Please wait ${waitSec} seconds before requesting another verification code.`,
          retryAfterSeconds: waitSec,
        };
      }

      // Save pending email as unverified (never trust prior verification status on change)
      await User.updateOne(
        { _id: userId },
        { $set: { email, emailVerified: false } },
      );

      const sent = await this.issueAndSendCode(userId, email);
      if (!sent.ok) {
        return {
          status: sent.status || 503,
          message: sent.message,
          email,
          emailVerified: false,
        };
      }

      return {
        status: 200,
        message: "Verification code sent to your email address.",
        email,
        emailVerified: false,
        expiresAt: sent.expiresAt,
        resendAvailableAt: sent.resendAvailableAt,
      };
    } catch (error: any) {
      if (error?.code === 11000) {
        return {
          status: 409,
          message: "This email address is already registered to another account.",
        };
      }
      return { status: 500, message: error?.message || "Unable to update email." };
    }
  }

  public async resendVerificationCode(userId: string) {
    try {
      const user = await User.findOne({ _id: userId, isDeleted: false }).select([
        "_id",
        "email",
        "emailVerified",
      ]);

      if (!user) {
        return { status: 404, message: "User account not found." };
      }

      const email = normalizeEmail(user.email);
      if (!email || !isValidEmailFormat(email)) {
        return { status: 400, message: "Please register a valid email address first." };
      }

      if (user.emailVerified === true) {
        return { status: 400, message: "This email address is already verified." };
      }

      const latest = await EmailVerification.findOne({ userId, email })
        .sort({ createdAt: -1 })
        .select(["resendAvailableAt"])
        .lean();

      if (
        latest &&
        latest.resendAvailableAt &&
        new Date(latest.resendAvailableAt).getTime() > Date.now()
      ) {
        const waitSec = Math.ceil(
          (new Date(latest.resendAvailableAt).getTime() - Date.now()) / 1000,
        );
        return {
          status: 429,
          message: `Please wait ${waitSec} seconds before requesting another verification code.`,
          retryAfterSeconds: waitSec,
        };
      }

      const sent = await this.issueAndSendCode(userId, email);
      if (!sent.ok) {
        return {
          status: sent.status || 503,
          message: sent.message,
        };
      }

      return {
        status: 200,
        message: "A new verification code has been sent to your email address.",
        email,
        emailVerified: false,
        expiresAt: sent.expiresAt,
        resendAvailableAt: sent.resendAvailableAt,
      };
    } catch (error: any) {
      return { status: 500, message: error?.message || "Unable to resend verification code." };
    }
  }

  public async verifyEmailCode(userId: string, rawCode: unknown) {
    try {
      const code = typeof rawCode === "string" ? rawCode.trim() : "";
      if (!/^\d{6}$/.test(code)) {
        return { status: 400, message: "Please enter a valid 6-digit verification code." };
      }

      const user = await User.findOne({ _id: userId, isDeleted: false }).select([
        "_id",
        "email",
        "emailVerified",
        "name",
        "phoneNumber",
        "userType",
      ]);

      if (!user) {
        return { status: 404, message: "User account not found." };
      }

      const email = normalizeEmail(user.email);
      if (!email) {
        return { status: 400, message: "No pending email address found for this account." };
      }

      if (user.emailVerified === true) {
        return {
          status: 200,
          message: "Email is already verified.",
          email,
          emailVerified: true,
        };
      }

      const record = await EmailVerification.findOne({
        userId,
        email,
        used: false,
      }).sort({ createdAt: -1 });

      if (!record) {
        return {
          status: 400,
          message: "No active verification code found. Please request a new code.",
        };
      }

      // Enforce expiry in application logic (do not rely solely on MongoDB TTL)
      if (new Date(record.expiresAt).getTime() <= Date.now()) {
        await EmailVerification.updateOne({ _id: record._id }, { $set: { used: true } });
        return {
          status: 400,
          message: "Verification code has expired. Please request a new code.",
        };
      }

      if (record.attempts >= MAX_VERIFICATION_ATTEMPTS) {
        await EmailVerification.updateOne({ _id: record._id }, { $set: { used: true } });
        return {
          status: 429,
          message: "Too many incorrect attempts. Please request a new verification code.",
        };
      }

      const expectedHash = hashVerificationCode(userId, email, code);
      const isMatch = safeEqualHex(expectedHash, record.verificationCodeHash);

      if (!isMatch) {
        const updatedRecord = await EmailVerification.findOneAndUpdate(
          { _id: record._id, used: false },
          { $inc: { attempts: 1 } },
          { new: true },
        ).lean();

        const attemptsNow = updatedRecord?.attempts ?? record.attempts + 1;
        if (attemptsNow >= MAX_VERIFICATION_ATTEMPTS) {
          await EmailVerification.updateOne({ _id: record._id }, { $set: { used: true } });
          return {
            status: 429,
            message: "Too many incorrect attempts. Please request a new verification code.",
          };
        }

        const remaining = MAX_VERIFICATION_ATTEMPTS - attemptsNow;
        return {
          status: 400,
          message: `Incorrect verification code. ${remaining} attempt(s) remaining.`,
        };
      }

      // Atomically consume the verification record so concurrent requests cannot reuse it
      const consumed = await EmailVerification.findOneAndUpdate(
        {
          _id: record._id,
          userId,
          email,
          used: false,
          expiresAt: { $gt: new Date() },
        },
        { $set: { used: true } },
        { new: true },
      );

      if (!consumed) {
        return {
          status: 400,
          message: "Verification code is no longer valid. Please request a new code.",
        };
      }

      // Mark only the exact pending email as verified
      const updatedUser = await User.findOneAndUpdate(
        { _id: userId, email },
        { $set: { emailVerified: true } },
        { new: true },
      )
        .select(["_id", "name", "phoneNumber", "email", "emailVerified", "userType"])
        .lean();

      if (!updatedUser) {
        return {
          status: 409,
          message: "Email address changed before verification completed. Please verify again.",
        };
      }

      return {
        status: 200,
        message: "Email verified successfully.",
        email: updatedUser.email,
        emailVerified: true,
        user: updatedUser,
      };
    } catch (error: any) {
      return { status: 500, message: error?.message || "Unable to verify email code." };
    }
  }
}
