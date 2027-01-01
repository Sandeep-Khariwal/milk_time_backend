import { NextFunction, Request, Response } from "express";
import User, { DistributorPermissions } from "../modals/user.modal";
import Entry from "../modals/entries.modal";
import { clientRequest } from "./jwtToken";
import { UserType } from "../interfaces";

export type DistributorPermissionKey = keyof DistributorPermissions;

export const DISTRIBUTOR_PERMISSION_KEYS: DistributorPermissionKey[] = [
  "addMilkEntry",
  "farmerPayment",
  "customerPayment",
  "editMilkEntry",
  "viewStocks",
  "manageStocks",
  "createUsers",
  "editRates",
];

export const DEFAULT_DISTRIBUTOR_PERMISSIONS: DistributorPermissions = {
  addMilkEntry: false,
  farmerPayment: false,
  customerPayment: false,
  editMilkEntry: false,
  viewStocks: false,
  manageStocks: false,
  createUsers: false,
  editRates: false,
};

/**
 * Normalize a raw permissions object into a strictly validated DistributorPermissions object.
 * - Missing / non-boolean values fail closed to false.
 * - Enforces dependency rule: manageStocks requires viewStocks.
 */
export const normalizeDistributorPermissions = (
  raw: any,
): DistributorPermissions => {
  const safe = raw && typeof raw === "object" ? raw : {};
  const viewStocks = safe.viewStocks === true;
  const manageStocks = viewStocks && safe.manageStocks === true;

  return {
    addMilkEntry: safe.addMilkEntry === true,
    farmerPayment: safe.farmerPayment === true,
    customerPayment: safe.customerPayment === true,
    editMilkEntry: safe.editMilkEntry === true,
    viewStocks,
    manageStocks,
    createUsers: safe.createUsers === true,
    editRates: safe.editRates === true,
  };
};

/**
 * Strictly validate an incoming Admin payload for updating distributor permissions.
 * Returns null with an error message if any key is missing or not a boolean.
 */
export const validateDistributorPermissionsPayload = (
  body: any,
): { valid: boolean; permissions?: DistributorPermissions; message?: string } => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, message: "Permissions payload must be an object." };
  }

  const candidate = body.permissions && typeof body.permissions === "object" ? body.permissions : body;

  for (const key of DISTRIBUTOR_PERMISSION_KEYS) {
    if ((key === "createUsers" || key === "editRates") && candidate[key] === undefined) {
      continue; // Backward compatibility: missing createUsers/editRates fails closed to false
    }
    if (typeof candidate[key] !== "boolean") {
      return {
        valid: false,
        message: `Permission "${key}" must be a boolean.`,
      };
    }
  }

  if (candidate.manageStocks === true && candidate.viewStocks !== true) {
    return {
      valid: false,
      message: "Manage Stocks permission requires View Stocks permission.",
    };
  }

  return {
    valid: true,
    permissions: normalizeDistributorPermissions(candidate),
  };
};

const sendForbidden = (res: Response, message: string) => {
  res.status(403).json({
    success: false,
    status: 403,
    message,
    data: null,
  });
};

/**
 * Load authenticated requester from DB (authoritative role, firmId, and permissions).
 * Fails closed on any missing user or DB error.
 */
const resolveTrustedUser = async (req: clientRequest, res: Response) => {
  const authUserId = req.user?._id;
  if (!authUserId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return null;
  }

  const dbUser = await User.findOne({ _id: authUserId, isDeleted: false })
    .select(["_id", "userType", "firmId", "isActive", "permissions"])
    .lean();

  if (!dbUser) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "User account not found or has been deactivated.",
      data: null,
    });
    return null;
  }

  if (dbUser.isActive === false) {
    sendForbidden(res, "Your account is inactive. Please contact your admin.");
    return null;
  }

  return {
    _id: String(dbUser._id),
    userType: dbUser.userType,
    firmId: String(dbUser.firmId || ""),
    permissions: normalizeDistributorPermissions(dbUser.permissions),
  };
};

const assertFirmMatchesParamIfPresent = (
  requesterFirmId: string,
  candidateFirmId: unknown,
): boolean => {
  if (candidateFirmId === undefined || candidateFirmId === null || candidateFirmId === "") {
    return true;
  }
  return String(candidateFirmId) === String(requesterFirmId);
};

/**
 * Enforce a specific distributor permission on a route.
 * - ADMIN: allowed within their own firm only.
 * - DISTRIBUTER: allowed only if the DB permission is true AND firm matches.
 * - All other roles: rejected with 403 Forbidden.
 */
export const requireDistributorPermission = (
  permission: DistributorPermissionKey,
  options?: { firmParam?: string },
) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const trusted = await resolveTrustedUser(req as clientRequest, res);
      if (!trusted) return;

      const firmParamKey = options?.firmParam || "id";
      const requestedFirmId =
        req.params?.[firmParamKey] ?? req.params?.firmId ?? req.body?.firm ?? req.body?.firmId;

      if (!assertFirmMatchesParamIfPresent(trusted.firmId, requestedFirmId)) {
        sendForbidden(res, "Forbidden: Cross-firm access is not allowed.");
        return;
      }

      if (trusted.userType === UserType.ADMIN) {
        next();
        return;
      }

      if (trusted.userType === UserType.DISTRIBUTER) {
        const perms = trusted.permissions;
        const allowed =
          permission === "manageStocks"
            ? perms.viewStocks && perms.manageStocks
            : perms[permission] === true;

        if (!allowed) {
          sendForbidden(
            res,
            "Forbidden: You do not have permission to perform this action.",
          );
          return;
        }

        next();
        return;
      }

      sendForbidden(res, "Forbidden: You do not have permission to perform this action.");
    } catch {
      sendForbidden(res, "Forbidden: Unable to verify permissions.");
    }
  };
};

/**
 * Route-specific middleware for POST /api/v1/entry/create:
 * - Creating a new entry (no _id): requires addMilkEntry.
 * - Editing an existing entry (_id present): requires editMilkEntry.
 * Also enforces firm ownership of the target user / entry.
 */
export const requireEntryCreateOrEditPermission = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const trusted = await resolveTrustedUser(req as clientRequest, res);
    if (!trusted) return;

    const isEdit = Boolean(req.body?._id && String(req.body._id).trim() !== "");
    const requiredPerm: DistributorPermissionKey = isEdit ? "editMilkEntry" : "addMilkEntry";

    // Always verify firm ownership of target entry or customer
    if (isEdit) {
      const existingEntry = await Entry.findById(req.body._id)
        .select(["_id", "firm", "customer"])
        .lean();
      if (!existingEntry) {
        res.status(404).json({
          success: false,
          status: 404,
          message: "Entry not found!!",
          data: null,
        });
        return;
      }
      if (String(existingEntry.firm) !== trusted.firmId) {
        sendForbidden(res, "Forbidden: Cannot modify entries from another firm.");
        return;
      }
    } else if (req.body?.customer) {
      const targetUser = await User.findById(req.body.customer)
        .select(["_id", "firmId", "isDeleted"])
        .lean();
      if (!targetUser || targetUser.isDeleted) {
        res.status(404).json({
          success: false,
          status: 404,
          message: "User not found!!",
          data: null,
        });
        return;
      }
      if (String(targetUser.firmId) !== trusted.firmId) {
        sendForbidden(res, "Forbidden: Target user does not belong to your firm.");
        return;
      }
    }

    if (req.body?.firm && String(req.body.firm) !== trusted.firmId) {
      sendForbidden(res, "Forbidden: Cross-firm access is not allowed.");
      return;
    }

    if (trusted.userType === UserType.ADMIN) {
      next();
      return;
    }

    if (trusted.userType === UserType.DISTRIBUTER) {
      if (!trusted.permissions[requiredPerm]) {
        sendForbidden(
          res,
          isEdit
            ? "Forbidden: You do not have permission to edit milk entries."
            : "Forbidden: You do not have permission to add milk entries.",
        );
        return;
      }
      next();
      return;
    }

    sendForbidden(res, "Forbidden: You do not have permission to perform this action.");
  } catch {
    sendForbidden(res, "Forbidden: Unable to verify permissions.");
  }
};

/**
 * Route-specific middleware for PUT /api/v1/user/setPayment/:id:
 * Looks up the target user's ACTUAL role from DB (never trusts client userType).
 * - target is farmer   => requires farmerPayment
 * - target is customer => requires customerPayment
 * Also enforces same-firm ownership.
 */
export const requirePaymentPermissionByTarget = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const trusted = await resolveTrustedUser(req as clientRequest, res);
    if (!trusted) return;

    const targetId = req.params?.id;
    const targetUser = await User.findOne({ _id: targetId, isDeleted: false })
      .select(["_id", "firmId", "userType"])
      .lean();

    if (!targetUser) {
      res.status(404).json({
        success: false,
        status: 404,
        message: "User not found!!",
        data: null,
      });
      return;
    }

    if (String(targetUser.firmId) !== trusted.firmId) {
      sendForbidden(res, "Forbidden: Cannot record payment for a user from another firm.");
      return;
    }

    if (
      targetUser.userType !== UserType.FARMER &&
      targetUser.userType !== UserType.CUSTOMER
    ) {
      res.status(400).json({
        success: false,
        status: 400,
        message: "Payments can only be recorded for farmers or customers.",
        data: null,
      });
      return;
    }

    const requiredPerm: DistributorPermissionKey =
      targetUser.userType === UserType.FARMER ? "farmerPayment" : "customerPayment";

    if (trusted.userType === UserType.ADMIN) {
      next();
      return;
    }

    if (trusted.userType === UserType.DISTRIBUTER) {
      if (!trusted.permissions[requiredPerm]) {
        sendForbidden(
          res,
          targetUser.userType === UserType.FARMER
            ? "Forbidden: You do not have permission to record farmer payments."
            : "Forbidden: You do not have permission to record customer payments.",
        );
        return;
      }
      next();
      return;
    }

    sendForbidden(res, "Forbidden: You do not have permission to perform this action.");
  } catch {
    sendForbidden(res, "Forbidden: Unable to verify permissions.");
  }
};

/**
 * Route-specific middleware for POST /api/v1/user/create:
 * - Always requires authentication (active, non-deleted user in DB).
 * - Enforces firm ownership (blocks cross-firm creation or editing).
 * - ADMIN: allowed within their own firm.
 * - DISTRIBUTER: allowed ONLY when DB permission createUsers === true,
 *   and strictly limited to FARMER and CUSTOMER accounts within their own firm.
 *   Prevents self-elevation, creating admins/distributors, or injecting permissions.
 * - All other roles: rejected with 403 Forbidden.
 */
export const requireCreateUserPermission = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const trusted = await resolveTrustedUser(req as clientRequest, res);
    if (!trusted) return;

    if (trusted.userType !== UserType.ADMIN && trusted.userType !== UserType.DISTRIBUTER) {
      sendForbidden(res, "Forbidden: You do not have permission to manage accounts.");
      return;
    }

    const requestedFirmId = req.body?.firmId ?? req.body?.firm;
    if (!assertFirmMatchesParamIfPresent(trusted.firmId, requestedFirmId)) {
      sendForbidden(res, "Forbidden: Cross-firm account operations are not allowed.");
      return;
    }

    const isUpdate = Boolean(req.body?._id && String(req.body._id).trim() !== "");

    if (isUpdate) {
      const targetUser = await User.findById(req.body._id)
        .select(["_id", "firmId", "userType", "isDeleted"])
        .lean();

      if (!targetUser || targetUser.isDeleted) {
        res.status(404).json({
          success: false,
          status: 404,
          message: "User not found!!",
          data: null,
        });
        return;
      }

      if (String(targetUser.firmId) !== trusted.firmId) {
        sendForbidden(res, "Forbidden: Cannot modify accounts from another firm.");
        return;
      }

      if (trusted.userType === UserType.DISTRIBUTER) {
        if (
          targetUser.userType !== UserType.FARMER &&
          targetUser.userType !== UserType.CUSTOMER
        ) {
          sendForbidden(
            res,
            "Forbidden: Distributors can only manage farmer or customer accounts.",
          );
          return;
        }

        if (trusted.permissions.createUsers) {
          // Prevent privilege escalation / permission tampering
          delete req.body.permissions;
          delete req.body.isSuperAdmin;
          delete req.body.userType;
          req.body.firmId = trusted.firmId;
        } else if (trusted.permissions.editRates) {
          // Strict rate-only enforcement: reject unrelated profile fields
          const allowedKeys = new Set(["_id", "cowRate", "buffaloRate", "firmId", "firm"]);
          const suppliedKeys = Object.keys(req.body || {}).filter(
            (k) => req.body[k] !== undefined,
          );
          const disallowedKeys = suppliedKeys.filter((k) => !allowedKeys.has(k));
          if (disallowedKeys.length > 0) {
            sendForbidden(
              res,
              "Forbidden: Your rate-edit permission only allows updating cowRate and buffaloRate.",
            );
            return;
          }
          const sanitized: Record<string, any> = {
            _id: req.body._id,
            firmId: trusted.firmId,
          };
          if (req.body.cowRate !== undefined) {
            const cowRate = Number(req.body.cowRate);
            if (!Number.isFinite(cowRate) || cowRate < 0) {
              res.status(400).json({
                success: false,
                status: 400,
                message: "cowRate must be a valid non-negative number.",
                data: null,
              });
              return;
            }
            sanitized.cowRate = cowRate;
          }
          if (req.body.buffaloRate !== undefined) {
            const buffaloRate = Number(req.body.buffaloRate);
            if (!Number.isFinite(buffaloRate) || buffaloRate < 0) {
              res.status(400).json({
                success: false,
                status: 400,
                message: "buffaloRate must be a valid non-negative number.",
                data: null,
              });
              return;
            }
            sanitized.buffaloRate = buffaloRate;
          }
          req.body = sanitized;
        } else {
          sendForbidden(
            res,
            "Forbidden: You do not have permission to manage farmer or customer accounts.",
          );
          return;
        }
      }

      next();
      return;
    }

    // Creating a new account
    const requestedType = req.body?.userType;
    if (trusted.userType === UserType.DISTRIBUTER) {
      if (!trusted.permissions.createUsers) {
        sendForbidden(
          res,
          "Forbidden: You do not have permission to create farmer or customer accounts.",
        );
        return;
      }
      if (requestedType !== UserType.FARMER && requestedType !== UserType.CUSTOMER) {
        sendForbidden(
          res,
          "Forbidden: Distributors can only create farmer or customer accounts.",
        );
        return;
      }
      delete req.body.permissions;
      delete req.body.isSuperAdmin;
    }

    // Always bind new accounts to the requester's trusted firm
    if (req.body && typeof req.body === "object") {
      req.body.firmId = trusted.firmId;
    }

    next();
  } catch {
    sendForbidden(res, "Forbidden: Unable to verify account-creation permissions.");
  }
};
