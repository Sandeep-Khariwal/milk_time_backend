import { Request, Response } from "express";
import { UserService } from "../services/user.service";
import { FirmService } from "../services/firm.service";
import { clientRequest } from "../middleware/jwtToken";

export const CreateFirm = async (req: Request, res: Response) => {
  const data = req.body;
  const trimmedState =
    typeof data.state === "string" ? data.state.trim() : "";
  const trimmedCity =
    typeof data.city === "string" ? data.city.trim() : "";
  const trimmedAddress =
    typeof data.address === "string" ? data.address.trim() : "";

  if (!trimmedState) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "State is required.",
      data: null,
    });
    return;
  }

  if (trimmedState.length > 100) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "State must be 100 characters or fewer.",
      data: null,
    });
    return;
  }

  if (!trimmedCity) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "City is required.",
      data: null,
    });
    return;
  }

  if (trimmedCity.length > 100) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "City must be 100 characters or fewer.",
      data: null,
    });
    return;
  }

  if (!trimmedAddress) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Full address is required.",
      data: null,
    });
    return;
  }

  if (trimmedAddress.length > 500) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Full address must be 500 characters or fewer.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const firmService = new FirmService();

  const adminResp: any = await userService.createAdmin(data);

  if (adminResp["status"] === 200) {
    const admin = adminResp["admin"];
    const token = adminResp["token"];
    const firmResp: any = await firmService.createFirm({
      name: data.firmName,
      state: trimmedState,
      city: trimmedCity,
      address: trimmedAddress,
      admin: admin._id,
    });

    if (firmResp["status"] === 200) {
      //update firmId in admin
      await userService.updateFirmInAdmin(admin._id, firmResp["firm"]._id);
      res.status(firmResp["status"]).json({
        status: firmResp["status"],
        firm: firmResp["firm"],
        admin,
        token,
        message: firmResp["message"],

      });
    } else {
      res
        .status(firmResp["status"])
        .json({ status: firmResp["status"], message: firmResp["message"] });
    }
  } else {
    res
      .status(adminResp["status"])
      .json({ status: adminResp["status"], message: adminResp["message"] });
  }
};

export const CreateNewStock = async (req: Request, res: Response) => {
  const { id } = req.params;
  const stock = req.body;
  const firmService = new FirmService();

  let response;
  if (stock._id && typeof stock._id === "string" && stock._id.trim() !== "") {
    response = await firmService.editStock(id, {
      ...stock,
      _id: stock._id.trim(),
      item: String(stock.item || "").trim(),
      quantity: Number(stock.quantity),
      price: Number(stock.price),
    });
  } else {
    response = await firmService.addNewStock(id, {
      item: String(stock.item || "").trim(),
      quantity: Number(stock.quantity),
      price: Number(stock.price),
    });
  }

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      stocks: response["stocks"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};
export const DeleteStock = async (req: Request, res: Response) => {
  const { id } = req.params;
  const {stockId} = req.body;
  const firmService = new FirmService();

  const response = await firmService.deleteStock(id, stockId);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      stocks: response["stocks"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};
export const GetAllStocks = async (req: Request, res: Response) => {
  const { id } = req.params;
  const firmService = new FirmService();

  const response = await firmService.getAllStock(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      stocks: response["stocks"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const AddStock = async (req: Request, res: Response) => {
  const { firmId, stockId } = req.params;
  const data = req.body;
  const firmService = new FirmService();

  //update stock
  const response = await firmService.addStock(firmId, data.quantity,stockId,);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      stocks: response["stocks"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};
export const GetAllFirms = async (req: clientRequest, res: Response) => {
  const firmService = new FirmService();
  const response: any = await firmService.getAllFirms(
    String(req.user?.firmId || ""),
  );

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      firms: response["firms"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const DeleteFirm = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const firmService = new FirmService();

  const response: any = await firmService.safeDeleteFirm(
    id,
    String(req.user?.firmId || ""),
  );

  res.status(response.status).json(response);
};
