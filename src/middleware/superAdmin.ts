import { NextFunction, Request, Response } from "express";
import User from "../modals/user.modal";
import { clientRequest } from "./jwtToken";

// Exact existing Super Admin firm IDs migrated from AdminNavigator.tsx.
// Optionally overridable via comma-separated SUPER_ADMIN_FIRM_IDS env var.
const DEFAULT_SUPER_ADMIN_FIRM_IDS = [
  "FIRM-4cb29350-6863-4ad7-bb17-d1f885ba34c7",
  "FIRM-8bab3f1a-c031-42df-b836-91ed29e6d743",
];

const getTrustedSuperAdminFirmIds = (): Set<string> => {
  const envVal = process.env.SUPER_ADMIN_FIRM_IDS;
  if (envVal && envVal.trim().length > 0) {
    return new Set(
      envVal
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }
  return new Set(DEFAULT_SUPER_ADMIN_FIRM_IDS);
};

export const isSuperAdminFirmId = (firmId?: string | null): boolean => {
  if (!firmId) return false;
  return getTrustedSuperAdminFirmIds().has(String(firmId).trim());
};

/**
 * Backend-authoritative Super Admin middleware.
 * Resolves the authenticated user directly from MongoDB and checks their
 * actual firmId against the trusted server-side allowlist.
 * Never trusts client-supplied flags, body/query firm IDs, or JWT claims alone.
 */
export const requireSuperAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const customReq = req as clientRequest;
  const authUserId = customReq.user?._id;

  if (!authUserId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  try {
    const dbUser = await User.findOne({ _id: authUserId, isDeleted: false }).select([
      "_id",
      "firmId",
      "userType",
    ]);

    if (!dbUser || dbUser.userType !== "admin") {
      res.status(403).json({
        success: false,
        status: 403,
        message: "Forbidden: Super Admin access required.",
        data: null,
      });
      return;
    }

    const actualFirmId = String(dbUser.firmId || "");
    if (!isSuperAdminFirmId(actualFirmId)) {
      res.status(403).json({
        success: false,
        status: 403,
        message: "Forbidden: Super Admin access required.",
        data: null,
      });
      return;
    }

    customReq.user = {
      ...customReq.user,
      _id: String(dbUser._id),
      firmId: actualFirmId,
      userType: dbUser.userType,
      isSuperAdmin: true,
    };

    next();
  } catch (error) {
    res.status(500).json({
      success: false,
      status: 500,
      message: "Unable to verify authorization.",
      data: null,
    });
  }
};
