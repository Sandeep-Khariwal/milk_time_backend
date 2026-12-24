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
} from "../controller/user.controller";
import { authenticateToken, requireRole } from "../middleware/jwtToken";
import { requireSuperAdmin } from "../middleware/superAdmin";
import { UserType } from "../interfaces";
const userRouter = express.Router();

userRouter.post("/create", CreateUser);
userRouter.post("/login", LoginUser);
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
userRouter.put("/saleProduct/:id", SaleProduct);

userRouter.put("/delete/:id", DeleteUser);
userRouter.put("/deleteFromDb/:id", DeleteUserFromDb);
userRouter.put("/setPayment/:id", SetPaymentForUser);
userRouter.put("/restore/:id", RestoreUserById);

userRouter.get("/getUser", authenticateToken, GetUser);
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
