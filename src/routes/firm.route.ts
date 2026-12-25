import express  from "express";
import { AddStock, CreateFirm, CreateNewStock, DeleteFirm, DeleteStock, GetAllFirms, GetAllStocks } from "../controller/firm.controller";
import { authenticateToken } from "../middleware/jwtToken";
import { requireSuperAdmin } from "../middleware/superAdmin";
import { requireDistributorPermission } from "../middleware/distributorPermissions";
const firmRouter = express.Router();

firmRouter.post("/create", CreateFirm);
firmRouter.post(
  "/addNewProduct/:id",
  authenticateToken,
  requireDistributorPermission("manageStocks"),
  CreateNewStock,
);
firmRouter.post(
  "/addStock/:firmId/:stockId",
  authenticateToken,
  requireDistributorPermission("manageStocks", { firmParam: "firmId" }),
  AddStock,
);

firmRouter.get(
  "/stocks/:id",
  authenticateToken,
  requireDistributorPermission("viewStocks"),
  GetAllStocks,
);
firmRouter.get("/all", authenticateToken, requireSuperAdmin, GetAllFirms);
firmRouter.delete("/:id", authenticateToken, requireSuperAdmin, DeleteFirm);
firmRouter.put(
  "/delete/:id",
  authenticateToken,
  requireDistributorPermission("manageStocks"),
  DeleteStock,
);

export default firmRouter
