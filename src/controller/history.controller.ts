import { Response } from "express";
import { HistoryService } from "../services/history.service";
import { UserService } from "../services/user.service";
import { FirmService } from "../services/firm.service";
import { UserType } from "../interfaces";
import { clientRequest } from "../middleware/jwtToken";
import History from "../modals/history.modal";
import User from "../modals/user.modal";

const denyForbidden = (res: Response, message = "Forbidden: You do not have permission to perform this action.") => {
  res.status(403).json({
    success: false,
    status: 403,
    message,
    data: null,
  });
};

const assertCanAccessUserHistory = async (
  req: clientRequest,
  res: Response,
  targetUserId: string,
): Promise<boolean> => {
  const authUser = req.user;
  if (!authUser) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return false;
  }

  // Farmers and customers can only read their own history
  if (authUser.userType === UserType.FARMER || authUser.userType === UserType.CUSTOMER) {
    if (String(authUser._id) !== String(targetUserId)) {
      denyForbidden(res, "Forbidden: You can only view your own history.");
      return false;
    }
    return true;
  }

  // Admins and distributers can only read history of users inside their own firm
  const targetUser = await User.findById(targetUserId).select(["_id", "firmId"]);
  if (!targetUser) {
    res.status(404).json({
      success: false,
      status: 404,
      message: "User not found!!",
      data: null,
    });
    return false;
  }

  if (String(targetUser.firmId) !== String(authUser.firmId)) {
    denyForbidden(res, "Forbidden: You cannot access records from another firm.");
    return false;
  }

  return true;
};

const getAuthorizedHistoryForFirm = async (
  req: clientRequest,
  res: Response,
  historyId: string,
) => {
  const authUser = req.user;
  const existing = await History.findById(historyId);
  if (!existing) {
    res.status(404).json({
      success: false,
      status: 404,
      message: "History record not found!",
      data: null,
    });
    return null;
  }

  if (String(existing.firm) !== String(authUser?.firmId)) {
    denyForbidden(res, "Forbidden: You cannot modify records from another firm.");
    return null;
  }

  return existing;
};

export const CreateHistory = async (req: clientRequest, res: Response) => {
  const data = req.body;
  if (data.firm && String(data.firm) !== String(req.user?.firmId)) {
    denyForbidden(res, "Forbidden: You cannot create history records for another firm.");
    return;
  }

  const historyService = new HistoryService();
  const userService = new UserService();
  const firmService = new FirmService();
  let isCustomer = false;
  if (data.userType === UserType.CUSTOMER) {
    isCustomer = true;
  }

  const histData = {
    ...data,
    firm: data.firm || req.user?.firmId,
    amount: isCustomer ? data.amount : -data.amount,
  };

  const response: any = await historyService.createHistory(histData);

  await firmService.saleStock(histData.firm, data.stockId, data.quantity);

  if (response["status"] === 200) {
    const history = response["history"];

    if (data.user) {
      let userResp: any;
      userResp = await userService.addHistoryInUser(
        data.user,
        history._id,
        data.amount,
        isCustomer,
      );

      if (userResp["status"] === 200) {
        res
          .status(userResp["status"])
          .json({ status: userResp["status"], message: userResp["message"] });
      } else {
        res
          .status(userResp["status"])
          .json({ status: userResp["status"], message: userResp["message"] });
      }
    } else {
      res
        .status(response["status"])
        .json({ status: response["status"], message: response["message"] });
    }
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetUserHistory = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  if (!(await assertCanAccessUserHistory(req, res, id))) return;

  const historyService = new HistoryService();

  const response = await historyService.getUsersHistory(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      data: response["history"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetUserAllHistory = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  if (!(await assertCanAccessUserHistory(req, res, id))) return;

  const historyService = new HistoryService();

  const response = await historyService.getUserAllsHistory(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      data: response["history"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetAllHistory = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  if (String(id) !== String(req.user?.firmId)) {
    denyForbidden(res, "Forbidden: You cannot access history from another firm.");
    return;
  }

  const { month } = req.query

  const historyService = new HistoryService();

  let response

  if (Number(month) === 1) {
    response = await historyService.getOneMonthHistory(id);
  } else {
    response = await historyService.getAllHistory(id);
  }

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      data: response["history"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const UpdateHistory = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const { userId, quantity, amount } = req.body;

  const existing = await getAuthorizedHistoryForFirm(req, res, id);
  if (!existing) return;

  const historyService = new HistoryService();
  const userService = new UserService();

  const histResp = await historyService.updateHistory(id, quantity, amount);

  if (histResp["status"] === 200) {
    const actualAmount: number = histResp["nextAmount"] ?? 0;
    const effectiveUserId = userId || existing.user;
    if (effectiveUserId) {
      await userService.addEarnings(effectiveUserId, actualAmount);
    }

    res.status(histResp["status"]).json({
      status: histResp["status"],
      message: histResp["message"],
    });
  } else {
    res
      .status(histResp["status"])
      .json({ status: histResp["status"], message: histResp["message"] });
  }
};

export const DeleteHistory = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const { userId, amount, userType } = req.body;

  const existing = await getAuthorizedHistoryForFirm(req, res, id);
  if (!existing) return;

  const historyService = new HistoryService();
  const userService = new UserService();
  const firmService = new FirmService();

  let isCustomer = false;
  let updateAmount = amount;
  if (userType === UserType.CUSTOMER) {
    isCustomer = true;
    updateAmount = -amount;
  }

  const effectiveUserId = userId || existing.user;
  if (effectiveUserId) {
    await userService.addHistoryInUser(effectiveUserId, id, updateAmount, isCustomer);
  }
  const response: any = await historyService.deleteHistoryById(id);

  if (response["status"] === 200) {
    const deletedHist = response["history"];
    const firmId = String(existing.firm || req.user?.firmId || "");
    if (firmId && deletedHist?.productName) {
      await firmService.addStock(firmId, deletedHist.quantity, "", deletedHist.productName);
    }

    res.status(response["status"]).json({
      status: response["status"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};


export const GetMonthlyPurchaseSummary = async (
  req: clientRequest,
  res: Response,
) => {
  const { id } = req.params;
  if (!(await assertCanAccessUserHistory(req, res, id))) return;

  const { fromDate, toDate } = req.query;

  const historyService = new HistoryService();

  const response = await historyService.GetMonthlyPurchaseSummary(
    id,
    new Date(fromDate as string),
    new Date(toDate as string),
  );

  if (response.status === 200) {
    res.status(200).json(response);
  } else {
    res.status(response.status).json(response);
  }
};


export const GetUserPaymentHistory = async (
  req: clientRequest,
  res: Response,
) => {
  try {
    const { id } = req.params;
    if (!(await assertCanAccessUserHistory(req, res, id))) return;

    const { fromDate, toDate } = req.query;

    if (!fromDate || !toDate) {
      return res.status(400).json({
        success: false,
        status: 400,
        message: "fromDate and toDate are required",
        data: null,
      });
    }

    const historyService = new HistoryService();

    const result = await historyService.GetUserPaymentHistory(
      id,
      new Date(fromDate as string),
      new Date(toDate as string),
    );

    return res.status(result.status).json(result);
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      status: 500,
      message: "Unable to fetch payment history.",
      data: null,
    });
  }
};