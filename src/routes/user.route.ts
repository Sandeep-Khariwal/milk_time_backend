import express from "express";
import {
  CreateBookKeeping,
  CreateUser,
  DeleteUser,
  DeleteUserFromDb,
  getAllCustomers,
  GetAllDistributers,
  getAllFarmers,
  GetAllUsers,
  GetDeletedUsers,
  GetUser,
  GetUserBookings,
  GetUserById,
  LoginUser,
  RestoreUserById,
  SaleProduct,
  SetPaymentForUser,
  UpdateNameAndPassword,
  GetSettlementSummary,
  ToggleUserActiveStatus,
  SuperAdminResetPassword,
  GetDistributorPermissions,
  UpdateDistributorPermissions,
  RegisterOrUpdateEmail,
  ResendEmailVerification,
  VerifyEmailCode,
  ForgotPasswordRequestOtp,
  ForgotPasswordVerifyOtp,
  ForgotPasswordReset,
} from "../controller/user.controller";
import { authenticateToken, requireRole } from "../middleware/jwtToken";
import { requireSuperAdmin } from "../middleware/superAdmin";
import {
  requireCreateUserPermission,
  requirePaymentPermissionByTarget,
} from "../middleware/distributorPermissions";
import { UserType } from "../interfaces";
const userRouter = express.Router();

userRouter.post(
  "/create",
  authenticateToken,
  requireCreateUserPermission,
  CreateUser,
);
userRouter.post("/login", LoginUser);
userRouter.post("/forgot-password/request-otp", ForgotPasswordRequestOtp);
userRouter.post("/forgot-password/verify-otp", ForgotPasswordVerifyOtp);
userRouter.post("/forgot-password/reset", ForgotPasswordReset);
userRouter.post("/createBooking/:id", CreateBookKeeping);
userRouter.put(
  "/updateAdmin/:id",
  authenticateToken,
  requireRole(UserType.ADMIN),
  UpdateNameAndPassword,
);
userRouter.put(
  "/toggleStatus/:id",
  authenticateToken,
  requireRole(UserType.ADMIN),
  ToggleUserActiveStatus,
);
userRouter.put(
  "/superadmin/reset-password/:id",
  authenticateToken,
  requireSuperAdmin,
  SuperAdminResetPassword,
);
userRouter.get(
  "/distributer/permissions/:id",
  authenticateToken,
  requireRole(UserType.ADMIN),
  GetDistributorPermissions,
);
userRouter.put(
  "/distributer/permissions/:id",
  authenticateToken,
  requireRole(UserType.ADMIN),
  UpdateDistributorPermissions,
);
userRouter.put("/saleProduct/:id", SaleProduct);

userRouter.put("/delete/:id", DeleteUser);
userRouter.put("/deleteFromDb/:id", DeleteUserFromDb);
userRouter.put(
  "/setPayment/:id",
  authenticateToken,
  requirePaymentPermissionByTarget,
  SetPaymentForUser,
);
userRouter.put("/restore/:id", RestoreUserById);

userRouter.get("/getUser", authenticateToken, GetUser);
userRouter.put("/email", authenticateToken, RegisterOrUpdateEmail);
userRouter.post("/email/resend-verification", authenticateToken, ResendEmailVerification);
userRouter.post("/email/verify", authenticateToken, VerifyEmailCode);
userRouter.get("/getUserBookings/:id", GetUserBookings);
userRouter.get("/getUser/:id", GetUserById);
userRouter.get("/getDeletedUser/:id", GetDeletedUsers);

userRouter.get(
  "/getAllDistributers/:id",
  authenticateToken,
  GetAllDistributers,
);
userRouter.get("/getAllCustomers/:id", authenticateToken, getAllCustomers);
userRouter.get("/getAllFarmers/:id", authenticateToken, getAllFarmers);
userRouter.get("/settlementSummary/:id", GetSettlementSummary);

export default userRouter;
