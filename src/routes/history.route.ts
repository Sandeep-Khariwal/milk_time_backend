import express from "express";
import {
  CreateHistory,
  DeleteHistory,
  GetAllHistory,
  GetUserAllHistory,
  GetUserHistory,
  GetUserPaymentHistory,
  GetMonthlyPurchaseSummary,
  UpdateHistory,
} from "../controller/history.controller";
import { authenticateToken, requireRole } from "../middleware/jwtToken";
import { UserType } from "../interfaces";
const historyRouter = express.Router();

// Write operations: Admin only
historyRouter.post("/create", authenticateToken, requireRole(UserType.ADMIN), CreateHistory);
historyRouter.put("/update/:id", authenticateToken, requireRole(UserType.ADMIN), UpdateHistory);
historyRouter.put("/delete/:id", authenticateToken, requireRole(UserType.ADMIN), DeleteHistory);

// Read operations: Authenticated users (ownership & firm checks enforced in controller)
historyRouter.get("/user/:id", authenticateToken, GetUserHistory);
historyRouter.get("/user/all/:id", authenticateToken, GetUserAllHistory);
historyRouter.get(
  "/all/:id",
  authenticateToken,
  requireRole(UserType.ADMIN, UserType.DISTRIBUTER),
  GetAllHistory,
);
historyRouter.get(
  "/user/monthly-summary/:id",
  authenticateToken,
  GetMonthlyPurchaseSummary
);
historyRouter.get(
  "/user/payment/:id",
  authenticateToken,
  GetUserPaymentHistory
);



export default historyRouter
