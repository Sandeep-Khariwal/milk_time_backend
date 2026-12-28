import { randomUUID } from "crypto";
import User from "../modals/user.modal";
import bcrypt from "bcryptjs";
import { generateAccessToken } from "../middleware/jwtToken";
import bookkeepingModel from "../modals/bookkeeping.model";
import Entry from "../modals/entries.modal";
import History from "../modals/history.modal";
import { isSuperAdminFirmId } from "../middleware/superAdmin";
import {
  DEFAULT_DISTRIBUTOR_PERMISSIONS,
  normalizeDistributorPermissions,
  validateDistributorPermissionsPayload,
} from "../middleware/distributorPermissions";

const stripPassword = (userDoc: any) => {
  if (!userDoc) return userDoc;
  const obj = typeof userDoc.toObject === "function" ? userDoc.toObject() : { ...userDoc };
  delete obj.password;
  if (obj.isActive === undefined) {
    obj.isActive = true;
  }
  return obj;
};

export const validateAndNormalizeDailyMilkWeight = (
  raw: any,
): {
  valid: boolean;
  value?: { cow?: number; buffalo?: number };
  status?: number;
  message?: string;
} => {
  if (raw === undefined) {
    return { valid: true, value: undefined };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      valid: false,
      status: 400,
      message: "Daily milk weight must be an object with optional cow and buffalo quantities.",
    };
  }

  const normalized: { cow?: number; buffalo?: number } = {};

  for (const key of ["cow", "buffalo"] as const) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) {
      continue;
    }
    const val = raw[key];
    if (val === undefined || val === null) {
      continue;
    }
    if (typeof val === "string" && val.trim() === "") {
      continue;
    }
    if (typeof val !== "number" && typeof val !== "string") {
      return {
        valid: false,
        status: 400,
        message: `Daily ${key} milk weight must be a valid non-negative number.`,
      };
    }
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) {
      return {
        valid: false,
        status: 400,
        message: `Daily ${key} milk weight must be a finite number greater than or equal to 0.`,
      };
    }
    normalized[key] = num;
  }

  return { valid: true, value: normalized };
};

export class UserService {
  public async createUser(data: {
    name: string;
    phoneNumber: string;
    password: string;
    userType: string;
    firmId: string;
    userCode: string;
    hisabCycleDays?: number;
    buffaloRate: number;
    cowRate: number;
    cowMilk?: {
      activeCowMilk: boolean;
      fixedAmount: boolean;
      fatAmount: boolean;
      snfAmount: boolean;
      morningTimeMilk: boolean;
      eveningTimeMilk: boolean;
    };
    buffaloMilk?: {
      activeBuffaloMilk: boolean;
      fixedAmount: boolean;
      fatAmount: boolean;
      snfAmount: boolean;
      morningTimeMilk: boolean;
      eveningTimeMilk: boolean;
    };
    dailyMilkWeight?: {
      cow?: number;
      buffalo?: number;
    };
  }) {
    try {
      const dailyWeightCheck = validateAndNormalizeDailyMilkWeight(data.dailyMilkWeight);
      if (!dailyWeightCheck.valid) {
        return { status: dailyWeightCheck.status, message: dailyWeightCheck.message };
      }

      const isUserPresent = await User.findOne({
        phoneNumber: data.phoneNumber,
      });
      if (isUserPresent) {
        return { status: 409, message: "User already exists with this phone number." };
      }
      const user = new User();
      user._id = `USER-${randomUUID()}`;
      user.name = data.name;
      user.phoneNumber = data.phoneNumber;
      user.userType = data.userType;
      user.firmId = data.firmId;

      if (data.userCode) {
        user.userCode = data.userCode;
      }

      if (data.hisabCycleDays) {
        user.hisabCycleDays = data.hisabCycleDays;
      }

      if (data.buffaloRate) {
        user.buffaloRate = data.buffaloRate;
        user.buffaloMilk = data.buffaloMilk;
      }
      if (data.cowRate) {
        user.cowRate = data.cowRate;
        user.cowMilk = data.cowMilk;
      }
      user.dailyMilkWeight = {
        cow: dailyWeightCheck.value?.cow ?? 0,
        buffalo: dailyWeightCheck.value?.buffalo ?? 0,
      };
      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(data.password, saltRounds);

      user.password = hashedPassword;

      if (data.userType === "distributer") {
        // Least-privilege default: newly created distributors start with all permissions disabled
        user.permissions = { ...DEFAULT_DISTRIBUTOR_PERMISSIONS };
      }

      const savedUser = await user.save();

      return { status: 200, user: stripPassword(savedUser), message: "User Created!!" };
    } catch (error: any) {
      console.log("error : ", error);

      return { status: 500, message: error.message };
    }
  }

  public async updatePassword(id: string, password: string) {
    try {
      if (!password || typeof password !== "string" || password.trim().length === 0) {
        return { status: 400, message: "A valid non-empty password is required." };
      }

      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(password, saltRounds);

      const user = await User.findByIdAndUpdate(
        id,
        {
          $set: { password: hashedPassword },
          $inc: { tokenVersion: 1 },
        },
        { new: true },
      ).select("-password");

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, user: stripPassword(user), message: "Password updated successfully." };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async toggleUserActiveStatus(
    id: string,
    isActive: boolean,
    adminFirmId: string,
  ) {
    try {
      const existing = await User.findOne({ _id: id, isDeleted: false }).select([
        "_id",
        "firmId",
        "name",
        "isActive",
        "userType",
      ]);

      if (!existing) {
        return { status: 404, message: "User not found!!" };
      }

      if (String(existing.firmId) !== String(adminFirmId)) {
        return {
          status: 403,
          message: "Forbidden: You cannot modify users from another firm.",
        };
      }

      const updated = await User.findByIdAndUpdate(
        id,
        { $set: { isActive } },
        { new: true },
      ).select(["_id", "name", "isActive", "userType"]);

      return {
        status: 200,
        isActive: updated?.isActive !== false,
        user: updated,
        message: isActive
          ? `${existing.name} activated successfully.`
          : `${existing.name} deactivated successfully.`,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getDistributorPermissions(distributorId: string, adminFirmId: string) {
    try {
      const distributor = await User.findOne({ _id: distributorId, isDeleted: false })
        .select(["_id", "name", "phoneNumber", "userType", "firmId", "permissions"])
        .lean();

      if (!distributor) {
        return { status: 404, message: "Distributor not found." };
      }

      if (distributor.userType !== "distributer") {
        return { status: 400, message: "Permissions can only be managed for distributor accounts." };
      }

      if (String(distributor.firmId) !== String(adminFirmId)) {
        return { status: 403, message: "Forbidden: You cannot access distributors from another firm." };
      }

      return {
        status: 200,
        distributor: {
          _id: distributor._id,
          name: distributor.name,
          phoneNumber: distributor.phoneNumber,
          permissions: normalizeDistributorPermissions(distributor.permissions),
        },
        permissions: normalizeDistributorPermissions(distributor.permissions),
        message: "Distributor permissions loaded successfully.",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async updateDistributorPermissions(
    distributorId: string,
    adminFirmId: string,
    rawPayload: any,
  ) {
    try {
      const validation = validateDistributorPermissionsPayload(rawPayload);
      if (!validation.valid || !validation.permissions) {
        return { status: 400, message: validation.message || "Invalid permissions payload." };
      }

      const existing = await User.findOne({ _id: distributorId, isDeleted: false })
        .select(["_id", "name", "userType", "firmId"])
        .lean();

      if (!existing) {
        return { status: 404, message: "Distributor not found." };
      }

      if (existing.userType !== "distributer") {
        return { status: 400, message: "Permissions can only be managed for distributor accounts." };
      }

      if (String(existing.firmId) !== String(adminFirmId)) {
        return { status: 403, message: "Forbidden: You cannot modify distributors from another firm." };
      }

      const updated = await User.findByIdAndUpdate(
        distributorId,
        { $set: { permissions: validation.permissions } },
        { new: true },
      )
        .select(["_id", "name", "phoneNumber", "userType", "permissions"])
        .lean();

      const normalized = normalizeDistributorPermissions(updated?.permissions);

      return {
        status: 200,
        distributor: {
          _id: updated?._id,
          name: updated?.name,
          phoneNumber: updated?.phoneNumber,
          permissions: normalized,
        },
        permissions: normalized,
        message: "Distributor permissions updated successfully.",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getAllUsers(firmId: string) {
    const userCounts = await User.aggregate([
      {
        $match: {
          firmId,
          isDeleted: false,
        },
      },
      {
        $group: {
          _id: "$userType",
          count: { $sum: 1 },
        },
      },
    ]);

    const result = {
      customers: 0,
      farmers: 0,
      distributers: 0,
    };

    userCounts.forEach((item) => {
      if (item._id === "customer") result.customers = item.count;
      if (item._id === "farmer") result.farmers = item.count;
      if (item._id === "distributer") result.distributers = item.count;
    });

    return { status: 200, data: result };
  }

  public async updateUser(
    id: string,
    data: {
      name: string;
      phoneNumber: string;
      password: string;
      userType: string;
      firmId: string;
      hisabCycleDays?: number;
      buffaloRate: number;
      cowRate: number;
      cowMilk?: {
        fixedAmount: boolean;
        fatAmount: boolean;
        snfAmount: boolean;
        morningTimeMilk: boolean;
        eveningTimeMilk: boolean;
      };
      buffaloMilk?: {
        fixedAmount: boolean;
        fatAmount: boolean;
        snfAmount: boolean;
        morningTimeMilk: boolean;
        eveningTimeMilk: boolean;
      };
      dailyMilkWeight?: {
        cow?: number;
        buffalo?: number;
      };
    },
  ) {
    try {
      const dailyWeightCheck = validateAndNormalizeDailyMilkWeight(data.dailyMilkWeight);
      if (!dailyWeightCheck.valid) {
        return { status: dailyWeightCheck.status, message: dailyWeightCheck.message };
      }

      const updateData: any = {
        ...data,
        buffaloRate: data.buffaloRate,
        cowRate: data.cowRate,
      };
      delete updateData.dailyMilkWeight;
      if (dailyWeightCheck.value) {
        if (dailyWeightCheck.value.cow !== undefined) {
          updateData["dailyMilkWeight.cow"] = dailyWeightCheck.value.cow;
        }
        if (dailyWeightCheck.value.buffalo !== undefined) {
          updateData["dailyMilkWeight.buffalo"] = dailyWeightCheck.value.buffalo;
        }
      }
      // Only update password (and invalidate existing JWTs via tokenVersion) when a non-empty password is supplied
      const hasNewPassword =
        typeof data.password === "string" && data.password.trim().length > 0;
      let updateQuery: any;
      if (hasNewPassword) {
        const saltRounds = 10;
        updateData.password = await bcrypt.hash(data.password, saltRounds);
        updateQuery = {
          $set: updateData,
          $inc: { tokenVersion: 1 },
        };
      } else {
        delete updateData.password;
        updateQuery = {
          $set: updateData,
        };
      }

      const savedUser = await User.findByIdAndUpdate(id, updateQuery, {
        new: true,
      }).select("-password");

      if (!savedUser) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, user: stripPassword(savedUser), message: "User updated!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async updateFirmInAdmin(id: string, firmId: string) {
    try {
      await User.findByIdAndUpdate(id, { $set: { firmId: firmId } });
      return { status: 200, message: "Admin updated!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getUserById(id: string) {
    try {
      const user = await User.findOne({ _id: id, isDeleted: false })
        .select("-password")
        .populate([
          {
            path: "firmId",
            select: ["_id", "name", "isDeleted"],
          },
        ]);

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      const safeUser = stripPassword(user);
      const firmIdStr = String((safeUser.firmId as any)?._id || safeUser.firmId || "");
      safeUser.isSuperAdmin = safeUser.userType === "admin" && isSuperAdminFirmId(firmIdStr);
      if (safeUser.userType === "distributer") {
        safeUser.permissions = normalizeDistributorPermissions(safeUser.permissions);
      }

      return { status: 200, user: safeUser, message: "user get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async restoreUserById(id: string) {
    try {
      const user = await User.findByIdAndUpdate(
        id,
        { isDeleted: false },
        { new: true },
      ).select("-password");

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, user: stripPassword(user), message: "user updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getDeletedUsers(id: string) {
    try {
      const users: any = await User.find({
        firmId: id,
        isDeleted: true,
      }).select([
        "_id",
        "name",
        "phoneNumber",
        "cowRate",
        "buffaloRate",
        "userType",
        "userCode",
      ]);

      if (!users && users.length) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, users, message: "users get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async getAllUserByFirmId(id: string) {
    try {
      const users: any = await User.find({
        firmId: id,
        isDeleted: false,
      }).select([
        "_id",
        "name",
        "phoneNumber",
        "buffaloRate",
        "userCode",
        "cowRate",
        "cowMilk",
        "buffaloMilk",
        "hisabCycleDays",
      ]);

      if (!users && users.length) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, users: users, message: "user get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async getAllDistributersByFirmId(id: string) {
    try {
      const users: any = await User.find({
        firmId: id,
        isDeleted: false,
        userType: "distributer",
      }).select(["_id", "name", "phoneNumber", "userType", "userCode"]);

      if (!users && users.length) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, users: users, message: "user get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getAllCustomersByFirmId(id: string) {
    try {
      const users: any = await User.find({
        firmId: id,
        isDeleted: false,
        userType: "customer",
      }).select([
        "_id",
        "name",
        "phoneNumber",
        "buffaloRate",
        "cowRate",
        "userCode",
        "userType",
        "cowMilk",
        "buffaloMilk",
        "hisabCycleDays",
        "earnings",
        "isActive",
        "dailyMilkWeight"
      ]);

      if (!users && users.length) {
        return { status: 404, message: "User not found!!" };
      }

      const tUsers = users.map((user: any) => {
        const { milkRate, ...rest } = user.toObject();

        return {
          ...rest,
          isActive: rest.isActive !== false,
          rate: milkRate,
        };
      });

      return { status: 200, users: tUsers, message: "user get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getAllFarmersByFirmId(id: string) {
    try {
      const users: any = await User.find({
        firmId: id,
        isDeleted: false,
        userType: "farmer",
      }).select([
        "_id",
        "name",
        "phoneNumber",
        "buffaloRate",
        "userCode",
        "cowRate",
        "cowMilk",
        "buffaloMilk",
        "hisabCycleDays",
        "earnings",
        "isActive",
        "dailyMilkWeight",
      ]);

      if (!users && users.length) {
        return { status: 404, message: "User not found!!" };
      }

      const formattedFarmers = users.map((u: any) => {
        const obj = u.toObject ? u.toObject() : u;
        return {
          ...obj,
          isActive: obj.isActive !== false,
        };
      });

      return { status: 200, users: formattedFarmers, message: "user get successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async loginUser(number: string, password: string) {
    try {
      const user: any = await User.findOne({
        phoneNumber: number,
        isDeleted: false,
      }).populate([
        {
          path: "firmId",
          select: ["_id", "name", "subscriptionExp", "isDeleted"],
        },
      ]);

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      if (user.firmId?.isDeleted) {
        return { status: 403, message: "This business account has been deleted." };
      }

      // Reject explicitly deactivated accounts; legacy accounts with undefined isActive remain active
      if (user.isActive === false) {
        return {
          status: 403,
          message: "Your account is inactive. Please contact your admin.",
        };
      }

      const isMatch = await bcrypt.compare(password, user.password);

      if (!isMatch) {
        return { status: 401, message: "Invalid phone number or password." };
      }

      let tokenPayload: any = {
        _id: user._id,
        instituteId: user.firmId._id,
        name: user.name,
        phoneNumber: user.phoneNumber,
        userType: user.userType,
        tokenVersion: Number(user.tokenVersion ?? 0),
      };

      let isSubscriptionExp = false;
      const token = generateAccessToken(tokenPayload);

      const safeUser = stripPassword(user);
      safeUser.isSuperAdmin =
        safeUser.userType === "admin" && isSuperAdminFirmId(String(user.firmId?._id || ""));
      if (safeUser.userType === "distributer") {
        safeUser.permissions = normalizeDistributorPermissions(safeUser.permissions);
      }

      return {
        status: 200,
        user: safeUser,
        token,
        isSubscriptionExp,
        message: "Login successfully!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async createAdmin(data: {
    name: string;
    phoneNumber: string;
    password: string;
  }) {
    try {
      const isUserPresent = await User.findOne({
        phoneNumber: data.phoneNumber,
      });
      if (isUserPresent) {
        return { status: 409, message: "User already exists with this phone number." };
      }
      const user = new User();
      user._id = `ADMN-${randomUUID()}`;
      user.name = data.name;
      user.phoneNumber = data.phoneNumber;
      user.userType = "admin";
      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(data.password, saltRounds);

      const subscriptionExp = new Date();
      subscriptionExp.setHours(0, 0, 0, 0);

      const token = generateAccessToken({
        _id: user._id,
        name: user.name,
        phoneNumber: user.phoneNumber,
        subscriptionExp,
      });

      user.password = hashedPassword;

      const savedUser = await user.save();

      return {
        status: 200,
        admin: stripPassword(savedUser),
        token,
        message: "User Created!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async productPurchase(
    id: string,
    data: {
      item: string;
      quantity: number;
      amount: number;
    },
  ) {
    try {
      const userDoc = await User.findById(id);
      if (!userDoc) {
        return { status: 404, message: "User not found!!" };
      }
      
      const earningAdjustment = userDoc.userType === "customer" ? data.amount : -data.amount;

      const user = await User.findByIdAndUpdate(
        id,
        {
          $push: { purchasedItem: data },
          $inc: { earnings: earningAdjustment },
        },
        { new: true },
      );

      return { status: 200, user };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async deleteUserById(id: string) {
    try {
      const user = await User.findByIdAndUpdate(
        id,
        { isDeleted: true },
        { new: true },
      );

      return { status: 200, user, message: "User Deleted!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async deleteParmanentUserById(id: string) {
    try {
      await User.findByIdAndDelete(id);

      return { status: 200, message: "User Deleted!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async addEntryId(id: string, entryId: string) {
    try {
      const user = await User.findByIdAndUpdate(id, {
        $push: { milkEntry: entryId },
      });

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      return { status: 200, message: "Entry added!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async addEarnings(id: string, amount: number) {
    try {
      const user = await User.findByIdAndUpdate(id, {
        $inc: { earnings: amount },
      });

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }
      return { status: 200, message: "Earnings updated!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getEntries(id: string) {
    try {
      const user = await User.findById(id).select("milkEntry");

      if (!user) {
        return { status: 404, message: "User not found!!" };
      }
      return { status: 200, user };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async addHistoryInUser(
    id: string,
    historyId: string,
    amount: number,
    isCustomer: boolean,
  ) {
    try {
      await User.findByIdAndUpdate(
        id,
        {
          $push: { history: historyId },
          $inc: { earnings: isCustomer ? amount : -amount },
        },
        { new: true },
      );

      return { status: 200, message: "user updated!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async removeHistoryFromUser(id: string, historyId: string) {
    try {
      await User.findByIdAndUpdate(
        id,
        {
          $pull: { history: historyId },
        },
        { new: true },
      );

      return { status: 200, message: "user updated!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getUsersBookings(id: string) {
    try {

      const bookkeeping: any = await bookkeepingModel.find({
        userId: id,
      });

      if (!bookkeeping && !bookkeeping.length) {
        return {
          status: 404,
          message: "No Bookings Found!!",
        };
      }

      return { status: 200, bookkeeping };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async createBookKeeping(
    id: string,
    data: {
      cowWeight: number;
      buffalowWeight: number;
      cowAmount: number;
      buffaloAmount: number;
      totalAmount: number;
    },
  ) {
    try {
      const user = await User.findById(id);

      if (!user) {
        return {
          status: 404,
          message: "User Not Found!!",
        };
      }

      const bookingKeep = new bookkeepingModel();
      bookingKeep._id = `BKNK-${randomUUID()}`;
      bookingKeep.userId = id;
      bookingKeep.cowWeight = data.cowWeight;
      bookingKeep.buffalowWeight = data.buffalowWeight;
      bookingKeep.cowAmount = data.cowAmount;
      bookingKeep.buffaloAmount = data.buffaloAmount;
      bookingKeep.totalAmount = data.totalAmount;

      const savedBookingKeep = await bookingKeep.save();

      return {
        status: 200,
        message: "bookingKeep created!!",
        bookingkeep: savedBookingKeep,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getSettlementSummary(id: string, fromDate: Date, toDate: Date) {
    try {
      const user = await User.findById(id);
      if (!user) {
        return { status: 404, message: "User not found!!" };
      }

      // Fetch all entries on or after fromDate to calculate previous pending backwards
      const futureEntries = await Entry.find({
        customer: id,
        date: { $gte: fromDate }
      });

      const futureHistory = await History.find({
        user: id,
        date: { $gte: fromDate }
      });

      let futureEntriesSum = 0;
      futureEntries.forEach(e => {
        const amt = Number(e.amount || 0);
        // Farmer milk sale reduces earnings (-amt); normal purchase increases (+amt)
        const signedAmt =
          user.userType === "farmer" && e.entryType === "sale" ? -amt : amt;
        futureEntriesSum += signedAmt;
      });

      let futureHistorySum = 0;
      futureHistory.forEach(h => {
        futureHistorySum += Number(h.amount || 0);
      });

      const previousPending = (user.earnings || 0) - futureEntriesSum - futureHistorySum;

      // Filter out records strictly within fromDate and toDate for current period
      const currentEntries = futureEntries.filter(e => e.date <= toDate);
      const currentHistory = futureHistory.filter(h => h.date <= toDate);

      let currentPeriodAmount = 0;
      let milkSaleTotal = 0;
      let paid = 0;

      const financialHistory: any[] = [];

      currentEntries.forEach(e => {
        const amt = Number(e.amount || 0);
        if (user.userType === "farmer" && e.entryType === "sale") {
          milkSaleTotal -= amt;
          const animalLabel = e.isBuffalo ? "BF" : "CW";
          financialHistory.push({
            _id: e._id,
            type: "milk_sale",
            date: e.date,
            createdAt: (e as any).createdAt || e.date,
            reason: `Milk Sale (${animalLabel} - ${Number(e.weight || 0)} kg @ ₹${Number(e.rate || 0).toFixed(2)})`,
            amount: -amt,
            weight: Number(e.weight || 0),
            rate: Number(e.rate || 0),
            isBuffalo: Boolean(e.isBuffalo),
          });
        } else {
          currentPeriodAmount += amt;
        }
      });

      currentHistory.forEach(h => {
        const amt = Number(h.amount || 0);
        // Payments have no productName. Purchases have productName.
        const isPayment = !h.productName || String(h.productName).trim() === "";
        if (isPayment) {
          paid += amt;
          financialHistory.push({
            _id: h._id,
            type: "payment",
            date: h.date,
            createdAt: (h as any).createdAt || h.date,
            reason:
              h.description && String(h.description).trim()
                ? String(h.description).trim()
                : user.userType === "farmer"
                  ? "Payment Paid"
                  : "Payment Received",
            amount: amt,
          });
        } else {
          currentPeriodAmount += amt;
          financialHistory.push({
            _id: h._id,
            type: "purchase",
            date: h.date,
            createdAt: (h as any).createdAt || h.date,
            reason: `Purchased: ${h.productName}`,
            amount: amt,
          });
        }
      });

      // Sort ascending by actual transaction date, with stable secondary tie-breakers
      financialHistory.sort((a, b) => {
        const dateDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
        if (dateDiff !== 0) return dateDiff;
        const createdDiff =
          new Date(a.createdAt || a.date).getTime() -
          new Date(b.createdAt || b.date).getTime();
        if (createdDiff !== 0) return createdDiff;
        return String(a._id || "").localeCompare(String(b._id || ""));
      });

      const totalPayable = previousPending + currentPeriodAmount;
      const remaining = totalPayable + paid + milkSaleTotal;

      return {
        status: 200,
        financialHistory,
        settlement: {
          periodStart: fromDate,
          periodEnd: toDate,
          previousPending,
          currentPeriodAmount,
          milkSaleTotal,
          totalPayable,
          paid,
          remaining
        },
        message: "Settlement summary fetched successfully"
      };

    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
}
