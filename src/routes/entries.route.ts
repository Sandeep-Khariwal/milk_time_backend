import express from "express";
import {
  CreateBulkEntries,
  CreateEntry,
  GetTodayAllEntries,
  GetUserEntries,
} from "../controller/entry.controller";
import { authenticateToken, requireRole } from "../middleware/jwtToken";
import { UserType } from "../interfaces";
const entryRouter = express.Router();

entryRouter.post("/create", CreateEntry);
entryRouter.post(
  "/bulk",
  authenticateToken,
  requireRole(UserType.ADMIN, UserType.DISTRIBUTER),
  CreateBulkEntries,
);
entryRouter.get("/:id", GetUserEntries);
entryRouter.get("/all/:id", GetTodayAllEntries);

export default entryRouter;
