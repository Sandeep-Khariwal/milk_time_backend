import express from "express";
import {
  CreateBulkEntries,
  CreateEntry,
  GetTodayAllEntries,
  GetUserEntries,
} from "../controller/entry.controller";
import { authenticateToken, requireRole } from "../middleware/jwtToken";
import {
  requireDistributorPermission,
  requireEntryCreateOrEditPermission,
} from "../middleware/distributorPermissions";
import { UserType } from "../interfaces";
const entryRouter = express.Router();

entryRouter.post(
  "/create",
  authenticateToken,
  requireEntryCreateOrEditPermission,
  CreateEntry,
);
entryRouter.post(
  "/bulk",
  authenticateToken,
  requireRole(UserType.ADMIN, UserType.DISTRIBUTER),
  requireDistributorPermission("addMilkEntry"),
  CreateBulkEntries,
);
entryRouter.get("/:id", GetUserEntries);
entryRouter.get("/all/:id", GetTodayAllEntries);

export default entryRouter;
