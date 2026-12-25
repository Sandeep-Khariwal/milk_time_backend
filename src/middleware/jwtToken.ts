import { NextFunction, Request, Response } from "express";
import jwt, { Secret } from "jsonwebtoken";
import dotenv from "dotenv";
import User from "../modals/user.modal";
dotenv.config();

export const generateAccessToken = (data: {
  _id: string;
  phoneNumber: string;
  instituteId?: string;
  name: string;
  userType?: string;
  subscriptionExp?: Date;
  tokenVersion?: number;
}): string => {
  const payload = {
    _id: data._id,
    phoneNumber: data.phoneNumber,
    name: data.name,
    subscriptionExp: data.subscriptionExp,
    instituteId: data.instituteId,
    tokenVersion: data.tokenVersion ?? 0,
    ...(data.userType ? { userType: data.userType } : {}),
  };
  return jwt.sign(payload, process.env.TOKEN_SECRET as Secret, {
    expiresIn: "365d",
  });
};

export interface clientRequest extends Request {
  id?: string;
  user?: any;
}

export const blacklistedTokens = new Set();
export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const customReq = req as clientRequest;

  try {
    const bearerToken = req.headers["authorization"];
    if (!bearerToken) {
      res.status(401).json({
        success: false,
        status: 401,
        message: "Authentication required. Please log in.",
        data: null,
      });
      return;
    }

    const token = bearerToken.split(" ")[1];
    if (!token) {
      res.status(401).json({
        success: false,
        status: 401,
        message: "Invalid authentication token format.",
        data: null,
      });
      return;
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, process.env.TOKEN_SECRET as string);
    } catch (err: any) {
      const expired = err?.name === "TokenExpiredError";
      res.status(401).json({
        success: false,
        status: 401,
        message: expired
          ? "Your session has expired. Please log in again."
          : "Invalid authentication token. Please log in again.",
        data: null,
      });
      return;
    }

    const currentTime = Math.floor(Date.now() / 1000);
    if (decoded.exp && decoded.exp < currentTime) {
      res.status(401).json({
        success: false,
        status: 401,
        message: "Your session has expired. Please log in again.",
        data: null,
      });
      return;
    }

    // Resolve current role, firmId, permissions, active status, and tokenVersion from DB
    const dbUser = await User.findOne({ _id: decoded._id, isDeleted: false }).select([
      "_id",
      "name",
      "phoneNumber",
      "userType",
      "firmId",
      "permissions",
      "isActive",
      "tokenVersion",
    ]);

    if (!dbUser) {
      res.status(401).json({
        success: false,
        status: 401,
        message: "User account not found or has been deactivated.",
        data: null,
      });
      return;
    }

    // Reject explicitly deactivated accounts on every protected request
    if (dbUser.isActive === false) {
      res.status(403).json({
        success: false,
        status: 403,
        message: "Your account is inactive. Please contact your admin.",
        data: null,
      });
      return;
    }

    // Backward-compatible session invalidation: missing tokenVersion treated as 0
    const dbTokenVersion = Number(dbUser.tokenVersion ?? 0);
    const jwtTokenVersion = Number(decoded.tokenVersion ?? 0);
    if (jwtTokenVersion !== dbTokenVersion) {
      res.status(401).json({
        success: false,
        status: 401,
        message: "Your session has been invalidated. Please log in again.",
        data: null,
      });
      return;
    }

    customReq.user = {
      ...decoded,
      _id: String(dbUser._id),
      name: dbUser.name,
      phoneNumber: dbUser.phoneNumber,
      userType: dbUser.userType,
      firmId: String(dbUser.firmId || decoded.instituteId || ""),
    };

    next();
  } catch (error) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication failed. Please log in again.",
      data: null,
    });
    return;
  }
};

export const requireRole = (...allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const customReq = req as clientRequest;
    const role = customReq.user?.userType;

    if (!role || !allowedRoles.includes(role)) {
      res.status(403).json({
        success: false,
        status: 403,
        message: "Forbidden: You do not have permission to perform this action.",
        data: null,
      });
      return;
    }

    next();
  };
};