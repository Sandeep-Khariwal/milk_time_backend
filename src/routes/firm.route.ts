import express  from "express";
import { AddStock, CreateFirm, CreateNewStock, DeleteFirm, DeleteStock, GetAllFirms, GetAllStocks } from "../controller/firm.controller";
import { authenticateToken } from "../middleware/jwtToken";
import { requireSuperAdmin } from "../middleware/superAdmin";
const firmRouter = express.Router();

firmRouter.post("/create", CreateFirm);
firmRouter.post("/addNewProduct/:id", CreateNewStock);
firmRouter.post("/addStock/:firmId/:stockId", AddStock);

firmRouter.get("/stocks/:id", GetAllStocks);
firmRouter.get("/all", authenticateToken, requireSuperAdmin, GetAllFirms);
firmRouter.delete("/:id", authenticateToken, requireSuperAdmin, DeleteFirm);
firmRouter.put("/delete/:id", authenticateToken, DeleteStock );

export default firmRouter
