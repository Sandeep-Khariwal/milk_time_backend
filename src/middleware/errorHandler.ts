import { NextFunction, Request, Response } from "express";
import multer from "multer";
import mongoose from "mongoose";

export interface AppError extends Error {
  status?: number;
  statusCode?: number;
  code?: number | string;
  type?: string;
}

export const errorHandler = (
  err: AppError,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  // Log diagnostic info on server without leaking passwords or tokens
  console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err.message);

  // 1. Malformed JSON payload (body-parser / express.json)
  if (err instanceof SyntaxError && (err.status === 400 || err.statusCode === 400) && "body" in err) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Invalid JSON payload in request.",
      data: null,
    });
    return;
  }

  // 2. Multer upload errors
  if (err instanceof multer.MulterError) {
    let message = "File upload error.";
    if (err.code === "LIMIT_FILE_SIZE") {
      message = "Uploaded file is too large. Maximum allowed size is 10 MB.";
    } else if (err.code === "LIMIT_UNEXPECTED_FILE") {
      message = "Unexpected file field in upload request.";
    }
    res.status(400).json({
      success: false,
      status: 400,
      message,
      data: null,
    });
    return;
  }

  // Multer custom fileFilter error (e.g. Excel only)
  if (err.message === "Only Excel files are allowed!!") {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Only Excel files (.xlsx or .xls) are allowed.",
      data: null,
    });
    return;
  }

  // 3. Mongoose validation errors
  if (err instanceof mongoose.Error.ValidationError) {
    const messages = Object.values(err.errors).map((e) => e.message);
    res.status(400).json({
      success: false,
      status: 400,
      message: messages.join(", ") || "Validation failed.",
      data: null,
    });
    return;
  }

  // 4. Mongoose CastError (invalid ID format)
  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Invalid identifier format.",
      data: null,
    });
    return;
  }

  // 5. MongoDB duplicate key error
  if (err.code === 11000) {
    res.status(409).json({
      success: false,
      status: 409,
      message: "A record with this value already exists.",
      data: null,
    });
    return;
  }

  // 6. JWT / Authentication errors
  if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
    res.status(401).json({
      success: false,
      status: 401,
      message:
        err.name === "TokenExpiredError"
          ? "Your session has expired. Please log in again."
          : "Invalid authentication token. Please log in again.",
      data: null,
    });
    return;
  }

  // 7. Known HTTP status errors
  const statusCode = Number(err.statusCode || err.status) || 500;
  const safeMessage =
    statusCode >= 500
      ? "Something went wrong on the server. Please try again later."
      : err.message || "Request could not be processed.";

  res.status(statusCode).json({
    success: false,
    status: statusCode,
    message: safeMessage,
    data: null,
  });
};
