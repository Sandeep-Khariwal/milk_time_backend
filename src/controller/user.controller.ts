import { UserType } from "../interfaces";
import { Request, Response } from "express";
import { UserService } from "../services/user.service";
import { EmailVerificationService } from "../services/emailVerification.service";
import { PasswordResetService } from "../services/passwordReset.service";
import { FirmService } from "../services/firm.service";
import { clientRequest } from "../middleware/jwtToken";
import { HistoryService } from "../services/history.service";
import { EntryService, computeUserDailyStatus } from "../services/entry.service";

export const CreateUser = async (req: Request, res: Response) => {
  const data = req.body;

  const userService = new UserService();
  const firmServices = new FirmService();
  let response;

  if (data._id) {
    response = await userService.updateUser(data._id, data);
  } else {
    response = await userService.createUser(data);
  }
  if (response["status"] === 200) {
    let userResp: any;
    const user: any = response["user"];
    if (!data._id && user.userType === UserType.CUSTOMER) {
      userResp = await firmServices.addNewCustomer(user.firmId, user._id);
    } else if (!data._id && user.userType === UserType.DISTRIBUTER) {
      userResp = await firmServices.addNewDistributer(user.firmId, user._id);
    } else if (!data._id && user.userType === UserType.FARMER) {
      userResp = await firmServices.addNewFarmer(user.firmId, user._id);
    }

    if (data._id || (userResp && userResp["status"] === 200)) {
      res.status(response["status"]).json({
        status: response["status"],
        user: response["user"],
        message: response["message"],
      });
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
};

export const UpdateNameAndPassword = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const { name, password } = req.body;

  // Verify the authenticated admin is updating their own account
  if (!req.user || String(req.user._id) !== String(id)) {
    res.status(403).json({
      success: false,
      status: 403,
      message: "Forbidden: You can only update your own account settings.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const firmService = new FirmService();

  let updatedPassword = false;
  if (typeof password === "string" && password.trim().length > 0) {
    const pwResp = await userService.updatePassword(id, password);
    if (pwResp["status"] !== 200) {
      res.status(pwResp["status"]).json({
        success: false,
        status: pwResp["status"],
        message: pwResp["message"],
        data: null,
      });
      return;
    }
    updatedPassword = true;
  }

  if (typeof name === "string" && name.trim().length > 0) {
    const firmId = String(req.user.firmId || "");
    if (firmId) {
      const firmResp = await firmService.updateFirmName(firmId, name.trim());
      if (firmResp["status"] !== 200) {
        res.status(firmResp["status"]).json({
          success: false,
          status: firmResp["status"],
          message: firmResp["message"],
          data: null,
        });
        return;
      }
    }
  }

  res.status(200).json({
    success: true,
    status: 200,
    message: updatedPassword
      ? "Settings and password updated successfully."
      : "Settings updated successfully.",
  });
};

export const ToggleUserActiveStatus = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const { isActive } = req.body;

  if (typeof isActive !== "boolean") {
    res.status(400).json({
      success: false,
      status: 400,
      message: "isActive must be a boolean value (true or false).",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const response = await userService.toggleUserActiveStatus(
    id,
    isActive,
    String(req.user?.firmId || ""),
  );

  res.status(response.status).json(response);
};

export const SuperAdminResetPassword = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const { password } = req.body;

  if (typeof password !== "string" || password.trim().length < 4) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "New password must be at least 4 characters long.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const response = await userService.updatePassword(id, password);

  if (response.status === 200) {
    res.status(200).json({
      success: true,
      status: 200,
      message: "Password reset successfully.",
    });
  } else {
    res.status(response.status).json({
      success: false,
      status: response.status,
      message: response.message,
      data: null,
    });
  }
};

export const LoginUser = async (req: Request, res: Response) => {
  const { phoneNumber, password } = req.body;
  const userService = new UserService();
  const response = await userService.loginUser(phoneNumber, password);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      user: response["user"],
      token: response["token"],
      isSubscriptionExp: response["isSubscriptionExp"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetUser = async (req: clientRequest, res: Response) => {
  const id = req.user._id;
  const userService = new UserService();

  const response = await userService.getUserById(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      user: response["user"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetUserBookings = async (req: Request, res: Response) => {
  const {id} = req.params;
  const userService = new UserService();

  const response:any = await userService.getUsersBookings(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      data: response["bookkeeping"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetUserById = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();

  const response = await userService.getUserById(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      user: response["user"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};
export const RestoreUserById = async (req: Request, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();

  const response = await userService.restoreUserById(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      user: response["user"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};
export const GetDeletedUsers = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();

  const response = await userService.getDeletedUsers(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      users: response["users"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetAllUsers = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();

  const response = await userService.getAllUserByFirmId(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      users: response["users"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const GetAllDistributers = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();

  const response = await userService.getAllDistributersByFirmId(id);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      users: response["users"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const getAllCustomers = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();
  const entryService = new EntryService();

  const response = await userService.getAllCustomersByFirmId(id);
  const shiftResp: any = await entryService.getDailyShiftStatusByFirm(id);

  if (response["status"] === 200 && shiftResp["status"] === 200) {
    const statusMap = shiftResp["statusMap"] || {};
    const isMorningNow = Boolean(shiftResp["isMorning"]);
    const formatedUser = response["users"]?.map((usrs: any) => {
      const uObj = usrs.toObject ? usrs.toObject() : usrs;
      const computed = computeUserDailyStatus(
        uObj,
        statusMap[String(uObj._id)],
        isMorningNow,
      );

      return {
        ...uObj,
        ...computed,
      };
    });

    res.status(200).json({
      status: 200,
      users: formatedUser,
      currentShift: shiftResp["shift"],
      shiftName: shiftResp["shift"] === "M" ? "Morning" : "Evening",
      istDate: shiftResp["istDateString"],
      isMorning: isMorningNow,
      message: response["message"],
    });
  } else {
    const errStatus = response["status"] !== 200 ? response["status"] : shiftResp["status"];
    const errMsg = response["status"] !== 200 ? response["message"] : shiftResp["message"];
    res.status(errStatus).json({ status: errStatus, message: errMsg });
  }
};
export const getAllFarmers = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();
  const entryService = new EntryService();

  const response = await userService.getAllFarmersByFirmId(id);
  const shiftResp: any = await entryService.getDailyShiftStatusByFirm(id);

  if (response["status"] === 200 && shiftResp["status"] === 200) {
    const statusMap = shiftResp["statusMap"] || {};
    const isMorningNow = Boolean(shiftResp["isMorning"]);

    const formatedUser = response["users"]?.map((u: any) => {
      const usrs = u.toObject ? u.toObject() : u;
      const computed = computeUserDailyStatus(
        usrs,
        statusMap[String(usrs._id)],
        isMorningNow,
      );

      return {
        ...usrs,
        ...computed,
      };
    });

    res.status(200).json({
      status: 200,
      users: formatedUser,
      currentShift: shiftResp["shift"],
      shiftName: shiftResp["shift"] === "M" ? "Morning" : "Evening",
      istDate: shiftResp["istDateString"],
      isMorning: isMorningNow,
      message: response["message"],
    });
  } else {
    const errStatus = response["status"] !== 200 ? response["status"] : shiftResp["status"];
    const errMsg = response["status"] !== 200 ? response["message"] : shiftResp["message"];
    res.status(errStatus).json({ status: errStatus, message: errMsg });
  }
};

export const SetPaymentForUser = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const data = req.body;
  const numericAmount = Number(data.amount);

  if (!Number.isFinite(numericAmount) || numericAmount === 0) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Payment amount must be a valid non-zero number.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const historyService = new HistoryService();

  const isCustomer = data.userType === "customer";
  const defaultDescription = isCustomer ? "Payment Received" : "Payment Paid";

  const historyData = {
    user: id,
    firm: data.firmId || data.firm,
    productName: "",
    description:
      typeof data.description === "string" && data.description.trim()
        ? data.description.trim()
        : defaultDescription,
    amount: numericAmount,
    quantity: 0,
    date: data.date ? new Date(data.date) : new Date(),
  };

  const historyResponse: any = await historyService.createHistory(historyData);

  let response: any = { status: 500, message: "Payment failed" };

  if (historyResponse.status === 200) {
    response = await userService.addEarnings(id, numericAmount);
    await userService.addHistoryInUser(id, historyResponse.history._id, 0, isCustomer);
  }

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      status: response["status"],
      message: isCustomer ? "Payment received successfully." : "Payment recorded successfully.",
      history: historyResponse.history,
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const DeleteUser = async (req: Request, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();
  // const firmService = new FirmService();

  const response = await userService.deleteUserById(id);

  if (response["status"] === 200) {
    // const user: any = response["user"];
    //remove userId from firm
    // await firmService.removeCustomer(user.firmId, id);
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

export const DeleteUserFromDb = async (req: Request, res: Response) => {
  const { id } = req.params;
  const userService = new UserService();
  // const firmService = new FirmService();
  const response = await userService.deleteParmanentUserById(id);

  if (response["status"] === 200) {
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

export const CreateBookKeeping = async (req: Request, res: Response) => {
  const { id } = req.params;
  const data = req.body
  const userService = new UserService();
  // const firmService = new FirmService();
  const response = await userService.createBookKeeping(id,data);

  if (response["status"] === 200) {
    res.status(response["status"]).json({
      data: response["bookingkeep"],
      message: response["message"],
    });
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const SaleProduct = async (req: Request, res: Response) => {
  const { id } = req.params;
  const data = req.body;
  const userService = new UserService();
  const firmService = new FirmService();
  const historyService = new HistoryService();

  // update user
  await userService.productPurchase(id, data);

  //update stock
  const response = await firmService.saleStock(
    data.firmId || data.firm,
    data.stockId,
    data.quantity,
  );

  // ADD HISTORY RECORD FOR PRODUCT SALE
  const historyData = {
    user: id,
    firm: data.firmId || data.firm,
    productName: data.item || data.productName || "Product",
    description: data.description || "",
    amount: data.userType === "customer" ? Number(data.amount) : -Number(data.amount),
    quantity: Number(data.quantity),
    date: data.date ? new Date(data.date) : new Date(),
  };

  const historyResponse: any = await historyService.createHistory(historyData);
  if (historyResponse.status === 200) {
    const isCustomer = data.userType === "customer";
    // We pass 0 as amount because productPurchase already updated the earnings correctly
    await userService.addHistoryInUser(id, historyResponse.history._id, 0, isCustomer);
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

export const GetSettlementSummary = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { fromDate, toDate } = req.query;

  if (!fromDate || !toDate) {
    return res.status(400).json({ status: 400, message: "fromDate and toDate are required" });
  }

  const userService = new UserService();
  const response = await userService.getSettlementSummary(
    id,
    new Date(fromDate as string),
    new Date(toDate as string)
  );

  if (response["status"] === 200) {
    res.status(response["status"]).json(response);
  } else {
    res.status(response["status"] as number).json({
      status: response["status"],
      message: response["message"]
    });
  }
};

export const GetDistributorPermissions = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const adminFirmId = String(req.user?.firmId || "");

  if (!adminFirmId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const response = await userService.getDistributorPermissions(id, adminFirmId);

  if (response.status === 200) {
    res.status(200).json({
      success: true,
      status: 200,
      message: response.message,
      data: {
        distributor: response.distributor,
        permissions: response.permissions,
      },
    });
  } else {
    res.status(response.status).json({
      success: false,
      status: response.status,
      message: response.message,
      data: null,
    });
  }
};

export const UpdateDistributorPermissions = async (req: clientRequest, res: Response) => {
  const { id } = req.params;
  const adminFirmId = String(req.user?.firmId || "");

  if (!adminFirmId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const userService = new UserService();
  const response = await userService.updateDistributorPermissions(id, adminFirmId, req.body);

  if (response.status === 200) {
    res.status(200).json({
      success: true,
      status: 200,
      message: response.message,
      data: {
        distributor: response.distributor,
        permissions: response.permissions,
      },
    });
  } else {
    res.status(response.status).json({
      success: false,
      status: response.status,
      message: response.message,
      data: null,
    });
  }
};

export const RegisterOrUpdateEmail = async (req: clientRequest, res: Response) => {
  const userId = String(req.user?._id || "");
  if (!userId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const service = new EmailVerificationService();
  const response = await service.registerOrUpdateEmail(userId, req.body?.email);

  res.status(response.status).json({
    success: response.status === 200,
    status: response.status,
    message: response.message,
    data: {
      email: response.email,
      emailVerified: response.emailVerified,
      expiresAt: response.expiresAt,
      resendAvailableAt: response.resendAvailableAt,
      retryAfterSeconds: response.retryAfterSeconds,
    },
  });
};

export const ResendEmailVerification = async (req: clientRequest, res: Response) => {
  const userId = String(req.user?._id || "");
  if (!userId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const service = new EmailVerificationService();
  const response = await service.resendVerificationCode(userId);

  res.status(response.status).json({
    success: response.status === 200,
    status: response.status,
    message: response.message,
    data: {
      email: response.email,
      emailVerified: response.emailVerified,
      expiresAt: response.expiresAt,
      resendAvailableAt: response.resendAvailableAt,
      retryAfterSeconds: response.retryAfterSeconds,
    },
  });
};

export const VerifyEmailCode = async (req: clientRequest, res: Response) => {
  const userId = String(req.user?._id || "");
  if (!userId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const service = new EmailVerificationService();
  const response = await service.verifyEmailCode(userId, req.body?.code);

  res.status(response.status).json({
    success: response.status === 200,
    status: response.status,
    message: response.message,
    data: {
      email: response.email,
      emailVerified: response.emailVerified,
      user: response.user,
    },
  });
};

export const ForgotPasswordRequestOtp = async (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || "unknown";

  const service = new PasswordResetService();
  const response = await service.requestOtp(req.body?.email, clientIp);

  res.status(response.status).json({
    success: response.success,
    status: response.status,
    message: response.message,
    data: null,
  });
};

export const ForgotPasswordVerifyOtp = async (req: Request, res: Response) => {
  const service = new PasswordResetService();
  const response = await service.verifyOtp(req.body?.email, req.body?.otp);

  res.status(response.status).json({
    success: response.success,
    status: response.status,
    message: response.message,
    data: response.success
      ? {
          resetToken: response.resetToken,
          resetTokenExpiresAt: response.resetTokenExpiresAt,
        }
      : null,
  });
};

export const ForgotPasswordReset = async (req: Request, res: Response) => {
  const service = new PasswordResetService();
  const response = await service.resetPassword(
    req.body?.resetToken,
    req.body?.newPassword,
    req.body?.confirmPassword,
  );

  res.status(response.status).json({
    success: response.success,
    status: response.status,
    message: response.message,
    data: null,
  });
};
