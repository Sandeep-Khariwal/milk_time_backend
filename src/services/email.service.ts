import nodemailer, { Transporter } from "nodemailer";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}

export const getSmtpConfig = (): SmtpConfig | null => {
  const host = (process.env.SMTP_HOST || "").trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = String(process.env.SMTP_SECURE ?? "true").toLowerCase() === "true";
  const user = (process.env.SMTP_EMAIL || "").trim();
  const pass = (process.env.SMTP_APP_PASSWORD || "").trim();

  if (!host || !Number.isFinite(port) || !user || !pass) {
    return null;
  }

  return { host, port, secure, user, pass };
};

export const isSmtpConfigured = (): boolean => getSmtpConfig() !== null;

let cachedTransporter: Transporter | null = null;
let cachedConfigKey = "";

const getTransporter = (cfg: SmtpConfig): Transporter => {
  const key = `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}`;
  if (!cachedTransporter || cachedConfigKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: {
        user: cfg.user,
        pass: cfg.pass,
      },
    });
    cachedConfigKey = key;
  }
  return cachedTransporter;
};

export const buildOtpEmailHtml = (params: {
  heading: string;
  message: string;
  code: string;
  expiryMinutes: number;
  warning: string;
}): string => {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #f8fafc; padding: 24px; border-radius: 12px; border: 1px solid #e2e8f0;">
      <div style="background: #5086E7; color: #ffffff; padding: 16px 20px; border-radius: 10px 10px 0 0; text-align: center;">
        <h2 style="margin: 0; font-size: 20px; letter-spacing: 0.5px;">Milk Bill</h2>
      </div>
      <div style="background: #ffffff; padding: 24px; border-radius: 0 0 10px 10px;">
        <h3 style="margin: 0 0 12px; color: #1e293b; font-size: 18px;">${params.heading}</h3>
        <p style="margin: 0 0 18px; color: #475569; font-size: 14px; line-height: 1.5;">${params.message}</p>
        <div style="background: #eff6ff; border: 1px dashed #5086E7; border-radius: 10px; padding: 16px; text-align: center; margin-bottom: 18px;">
          <span style="font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #1e3a8a;">${params.code}</span>
        </div>
        <p style="margin: 0 0 10px; color: #475569; font-size: 13px;">
          This code expires in <strong>${params.expiryMinutes} minutes</strong>.
        </p>
        <p style="margin: 0; color: #64748b; font-size: 12px; line-height: 1.4;">
          ${params.warning}
        </p>
      </div>
    </div>
  `;
};

export const sendEmail = async (params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> => {
  const cfg = getSmtpConfig();
  if (!cfg) {
    return {
      ok: false,
      error: "Email service is not configured on the server.",
    };
  }

  try {
    const transporter = getTransporter(cfg);
    await transporter.sendMail({
      from: `"Milk Bill" <${cfg.user}>`,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    return { ok: true };
  } catch (err: any) {
    // Never log SMTP credentials, app password, or OTP codes
    console.error("SMTP delivery failed:", err?.code || err?.message || "unknown error");
    return {
      ok: false,
      error: "Unable to send email right now. Please try again later.",
    };
  }
};

export const sendEmailVerificationCode = async (
  toEmail: string,
  code: string,
  expiryMinutes: number = 5,
): Promise<{ ok: boolean; error?: string }> => {
  const html = buildOtpEmailHtml({
    heading: "Verify your email address",
    message:
      "Use the verification code below to confirm this email address for your Milk Bill account.",
    code,
    expiryMinutes,
    warning:
      "Do not share this code with anyone. If you did not request this email verification, you can safely ignore this email.",
  });

  const text = `Milk Bill - Email Verification\n\nYour verification code is: ${code}\nIt expires in ${expiryMinutes} minutes.\n\nDo not share this code with anyone. If you did not request this, please ignore this email.`;

  return sendEmail({
    to: toEmail,
    subject: "Milk Bill — Verify Your Email Address",
    html,
    text,
  });
};

export const sendPasswordResetOtpEmail = async (
  toEmail: string,
  otp: string,
  expiryMinutes: number = 5,
): Promise<{ ok: boolean; error?: string }> => {
  const html = buildOtpEmailHtml({
    heading: "Password Reset Request",
    message:
      "We received a request to reset the password for your Milk Bill account. Use the one-time code below to proceed.",
    code: otp,
    expiryMinutes,
    warning:
      "Never share this code with anyone. If you did not request a password reset, please ignore this email and keep your account secure.",
  });

  const text = `Milk Bill - Password Reset\n\nYour password reset OTP is: ${otp}\nIt expires in ${expiryMinutes} minutes.\n\nNever share this code with anyone. If you did not request a password reset, please ignore this email.`;

  return sendEmail({
    to: toEmail,
    subject: "Milk Bill — Password Reset OTP",
    html,
    text,
  });
};
