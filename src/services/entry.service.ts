import { randomUUID } from "crypto";
import Entry from "../modals/entries.modal";
import DairySale from "../modals/dairySale.model";
import User from "../modals/user.modal";
import moment from "moment-timezone";
import {
  formatDate,
  getCurrentTimeZoneIST,
  getTodayDDMMYYYY,
  getISTShiftInfo,
  getISTMorningBoundaries,
  getISTEveningBoundaries,
  getISTDayBoundaries,
  IST_OFFSET_MS,
} from "../helper/helperFunctions";

export interface UserDailyEntryFlags {
  cowMorning: boolean;
  cowEvening: boolean;
  buffaloMorning: boolean;
  buffaloEvening: boolean;
  anyMorning: boolean;
  anyEvening: boolean;
  anyEntry: boolean;
}

export interface ComputedUserDailyStatus {
  milkUpdated: boolean;
  morningUpdated: boolean;
  eveningUpdated: boolean;
  requiresMorning: boolean;
  requiresEvening: boolean;
}

export const computeUserDailyStatus = (
  user: any,
  flags: UserDailyEntryFlags | undefined,
  isMorningNow: boolean,
): ComputedUserDailyStatus => {
  const rec: UserDailyEntryFlags = flags || {
    cowMorning: false,
    cowEvening: false,
    buffaloMorning: false,
    buffaloEvening: false,
    anyMorning: false,
    anyEvening: false,
    anyEntry: false,
  };

  const cowActive = Boolean(user?.cowMilk?.activeCowMilk);
  const buffaloActive = Boolean(user?.buffaloMilk?.activeBuffaloMilk);

  const cowNeedsM = cowActive
    ? Boolean(user?.cowMilk?.morningTimeMilk)
    : !buffaloActive && Boolean(user?.cowMilk?.morningTimeMilk);
  const cowNeedsE = cowActive
    ? Boolean(user?.cowMilk?.eveningTimeMilk)
    : !buffaloActive && Boolean(user?.cowMilk?.eveningTimeMilk);

  const buffaloNeedsM = buffaloActive
    ? Boolean(user?.buffaloMilk?.morningTimeMilk)
    : !cowActive && Boolean(user?.buffaloMilk?.morningTimeMilk);
  const buffaloNeedsE = buffaloActive
    ? Boolean(user?.buffaloMilk?.eveningTimeMilk)
    : !cowActive && Boolean(user?.buffaloMilk?.eveningTimeMilk);

  const requiresMorning = cowNeedsM || buffaloNeedsM;
  const requiresEvening = cowNeedsE || buffaloNeedsE;

  const morningComplete =
    (!cowNeedsM || rec.cowMorning) && (!buffaloNeedsM || rec.buffaloMorning);
  const eveningComplete =
    (!cowNeedsE || rec.cowEvening) && (!buffaloNeedsE || rec.buffaloEvening);

  const morningUpdated = requiresMorning ? morningComplete : rec.anyMorning;
  const eveningUpdated = requiresEvening ? eveningComplete : rec.anyEvening;

  let milkUpdated = false;
  if (requiresMorning && requiresEvening) {
    // Morning and evening slots are independent in IST:
    // 00:00–11:59 IST depends only on morning; 12:00–23:59 IST depends only on evening
    milkUpdated = isMorningNow ? morningComplete : eveningComplete;
  } else if (requiresMorning) {
    // Morning only: RED at midnight until saved; evening slot is GREEN (not expected)
    milkUpdated = isMorningNow ? morningComplete : true;
  } else if (requiresEvening) {
    // Evening only: morning slot is GREEN (not expected); RED at 12:00 PM IST until saved
    milkUpdated = isMorningNow ? true : eveningComplete;
  } else {
    // No explicit shift configured: green if any entry exists today
    milkUpdated = rec.anyEntry;
  }

  return {
    milkUpdated,
    morningUpdated,
    eveningUpdated,
    requiresMorning,
    requiresEvening,
  };
};

export class EntryService {
  // ✅ CREATE ENTRY (original + inactive account guard + purchase/sale entryType)
  public async createEntry(data: {
    weight: number;
    fat: number;
    rate: number;
    amount: number;
    customer: string;
    timeZone: string;
    isBuffalo: boolean;
    date: Date;
    firm: string;
    snf: number;
    clr: number;
    entryType?: "purchase" | "sale";
  }) {
    try {
      const entryType = data.entryType ?? "purchase";
      if (entryType !== "purchase" && entryType !== "sale") {
        return {
          status: 400,
          message: 'Invalid entryType. Allowed values are "purchase" or "sale".',
        };
      }

      const numericWeight = Number(data.weight);
      const numericRate = Number(data.rate);
      const numericAmount = Number(data.amount);
      const numericFat = Number(data.fat) || 0;
      const numericSnf = Number(data.snf) || 0;

      if (!Number.isFinite(numericWeight) || numericWeight < 0) {
        return { status: 400, message: "Quantity/weight must be a valid non-negative number." };
      }
      if (!Number.isFinite(numericRate) || numericRate < 0) {
        return { status: 400, message: "Invalid milk rate." };
      }
      if (!Number.isFinite(numericAmount) || numericAmount < 0) {
        return { status: 400, message: "Invalid entry amount." };
      }
      if (!Number.isFinite(numericFat) || numericFat < 0) {
        return { status: 400, message: "Invalid FAT value." };
      }
      if (!Number.isFinite(numericSnf) || numericSnf < 0) {
        return { status: 400, message: "Invalid SNF value." };
      }

      const parsedDate = data.date ? new Date(data.date) : new Date();
      if (isNaN(parsedDate.getTime())) {
        return { status: 400, message: "Invalid entry date." };
      }

      // Service-level check: block entries for missing, deleted, or inactive users
      const targetUser = await User.findById(data.customer)
        .select(["_id", "isActive", "isDeleted", "firmId", "userType"])
        .lean();

      if (!targetUser || targetUser.isDeleted) {
        return { status: 404, message: "User not found!!" };
      }

      if (data.firm && String(targetUser.firmId) !== String(data.firm)) {
        return {
          status: 403,
          message: "Forbidden: User does not belong to this firm.",
        };
      }

      if (targetUser.isActive === false) {
        return {
          status: 403,
          message:
            "This account is inactive. Please contact your admin to reactivate it before adding milk entries.",
        };
      }

      if (entryType === "sale" && targetUser.userType !== "farmer") {
        return {
          status: 400,
          message: "Milk sale entries are only supported for farmer accounts.",
        };
      }

      const entry = new Entry();

      entry._id = `ENTY-${randomUUID()}`;
      entry.weight = numericWeight;
      entry.amount = numericAmount;
      entry.customer = data.customer;
      entry.firm = String(data.firm || targetUser.firmId);
      entry.timeZone = data.timeZone;
      entry.rate = numericRate;
      entry.isBuffalo = Boolean(data.isBuffalo);
      entry.snf = numericSnf;
      entry.clr = Number(data.clr) || 0;
      entry.entryType = entryType;

      // ✅ ORIGINAL: just store UTC date instant
      entry.date = parsedDate;

      if (numericFat) {
        entry.fat = numericFat;
      }

      const savedEntry = await entry.save();

      return {
        status: 200,
        entry: savedEntry,
        targetUserType: targetUser.userType,
        message: entryType === "sale" ? "Milk Sale Created!!" : "Entry Created!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ EDIT ENTRY (original)
  public async editEntry(data: {
    _id: string;
    weight: number;
    fat: number;
    rate: number;
    amount: number;
    customer: string;
    firm: string;
    date: Date;
    snf?: number;
    clr?: number;
  }) {
    try {
      const entry = await Entry.findById(data._id);

      if (!entry) {
        return { status: 404, message: "Entry not found!!" };
      }

      const previousAmount = entry.amount;
      const isSale = entry.entryType === "sale";
      const diffAmount = Number(data.amount) - Number(previousAmount);
      // For farmer sale entries, balance impact is negative (-amount)
      const actualAmount = isSale ? -diffAmount : diffAmount;

      await Entry.findByIdAndUpdate(data._id, {
        ...data,
        date: data.date,
        isEdited: true,
      });

      return {
        status: 200,
        actualAmount,
        message: "Entry Updated!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ ORIGINAL FILTER LOGIC (DB-based, not string)
  public async getEntriesByIds(id: string, data: any) {
    try {
      const { fromDate, toDate, skip = 0 } = data;

      const query: any = {
        customer: id,
      };

      const limit = 31;
      const skipValue = Number(skip);

      // ✅ CASE 1: No filter → current month (IST safe)
      if (!fromDate && !toDate) {
        const start = moment()
          .tz("Asia/Kolkata")
          .startOf("month") // 1st 12:00 AM IST
          .toDate();

        const end = moment()
          .tz("Asia/Kolkata")
          .endOf("month") // last day 11:59 PM IST
          .toDate();

        query.date = {
          $gte: start,
          $lte: end,
        };
      }

      // ✅ CASE 2: Filter applied (IST safe)
      if (fromDate && toDate) {
        const start = moment
          .tz(fromDate, "Asia/Kolkata")
          .startOf("day") // 12:00 AM IST
          .toDate();

        const end = moment
          .tz(toDate, "Asia/Kolkata")
          .endOf("day") // 11:59 PM IST
          .toDate();

        query.date = {
          $gte: start,
          $lte: end,
        };
      }

      const entries = await Entry.find(query)
        .sort({ date: 1 })
        .skip(fromDate && toDate ? 0 : skipValue);

      return { status: 200, entries };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ MORNING ENTRY (IST-aware)
  public async getAllUserIdIfTodayMorningEntry(firmId: string, referenceDate: Date = new Date()) {
    try {
      const { shiftStartUtc, shiftEndUtc } = getISTMorningBoundaries(referenceDate);

      const users = await Entry.find({
        firm: firmId,
        date: {
          $gte: shiftStartUtc,
          $lt: shiftEndUtc,
        },
        $or: [
          { timeZone: "M" },
          { timeZone: "Morning" },
          { timeZone: { $exists: false } },
          { timeZone: null },
          { timeZone: "" },
        ],
      }).select("customer");

      return { status: 200, users };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ EVENING ENTRY (IST-aware)
  public async getAllUserIdIfTodayEveningEntry(firmId: string, referenceDate: Date = new Date()) {
    try {
      const { shiftStartUtc, shiftEndUtc } = getISTEveningBoundaries(referenceDate);

      const users = await Entry.find({
        firm: firmId,
        date: {
          $gte: shiftStartUtc,
          $lt: shiftEndUtc,
        },
        $or: [
          { timeZone: "E" },
          { timeZone: "Evening" },
          { timeZone: { $exists: false } },
          { timeZone: null },
          { timeZone: "" },
        ],
      }).select("customer");

      return { status: 200, users };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ FIRM-SCOPED IST DAILY SHIFT STATUS MAP (single query, zero N+1)
  public async getDailyShiftStatusByFirm(firmId: string, referenceDate: Date = new Date()) {
    try {
      const { dayStartUtc, dayEndUtc } = getISTDayBoundaries(referenceDate);
      const { shift, istDateString, isMorning } = getISTShiftInfo(referenceDate);

      const entries = await Entry.find({
        firm: firmId,
        date: {
          $gte: dayStartUtc,
          $lte: dayEndUtc,
        },
      })
        .select(["customer", "timeZone", "isBuffalo", "date"])
        .lean();

      const statusMap: Record<string, UserDailyEntryFlags> = {};

      for (const ent of entries as any[]) {
        const uid = String(ent.customer || "");
        if (!uid) continue;

        if (!statusMap[uid]) {
          statusMap[uid] = {
            cowMorning: false,
            cowEvening: false,
            buffaloMorning: false,
            buffaloEvening: false,
            anyMorning: false,
            anyEvening: false,
            anyEntry: false,
          };
        }

        const tz = String(ent.timeZone || "").trim();
        let entryIsMorning: boolean;
        if (tz === "M" || tz === "Morning") {
          entryIsMorning = true;
        } else if (tz === "E" || tz === "Evening") {
          entryIsMorning = false;
        } else {
          const istDate = new Date(new Date(ent.date).getTime() + IST_OFFSET_MS);
          entryIsMorning = istDate.getUTCHours() < 12;
        }

        const isBuf = Boolean(ent.isBuffalo);
        statusMap[uid].anyEntry = true;

        if (entryIsMorning) {
          statusMap[uid].anyMorning = true;
          if (isBuf) {
            statusMap[uid].buffaloMorning = true;
          } else {
            statusMap[uid].cowMorning = true;
          }
        } else {
          statusMap[uid].anyEvening = true;
          if (isBuf) {
            statusMap[uid].buffaloEvening = true;
          } else {
            statusMap[uid].cowEvening = true;
          }
        }
      }

      return {
        status: 200,
        statusMap,
        shift,
        istDateString,
        isMorning,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ TODAY ENTRIES STATUS (IST-aware full day distinct query - any entry today marks user GREEN)
  public async getUserIdsWithEntryToday(firmId: string, referenceDate: Date = new Date()) {
    try {
      const { dayStartUtc, dayEndUtc } = getISTDayBoundaries(referenceDate);

      const userIds = await Entry.distinct("customer", {
        firm: firmId,
        date: {
          $gte: dayStartUtc,
          $lte: dayEndUtc,
        },
      });

      const { shift, istDateString } = getISTShiftInfo(referenceDate);

      return {
        status: 200,
        userIds: userIds.map((id: any) => String(id)),
        shift,
        istDateString,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ CURRENT SHIFT ENTRIES (IST-aware distinct query)
  public async getUserIdsWithEntryInCurrentShift(firmId: string, referenceDate: Date = new Date()) {
    try {
      const { shift, shiftStartUtc, shiftEndUtc, istDateString } = getISTShiftInfo(referenceDate);

      const userIds = await Entry.distinct("customer", {
        firm: firmId,
        date: {
          $gte: shiftStartUtc,
          $lt: shiftEndUtc,
        },
        $or: [
          { timeZone: shift },
          { timeZone: shift === "M" ? "Morning" : "Evening" },
          { timeZone: { $exists: false } },
          { timeZone: null },
          { timeZone: "" },
        ],
      });

      return {
        status: 200,
        userIds: userIds.map((id: any) => String(id)),
        shift,
        istDateString,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  // ✅ DAILY ENTRIES & P/L (IST-aware full day, includes Dairy Sales revenue, supports server-side pagination)
  public async getTodayEntriesByCustomer(
    firmId: string,
    referenceDate: Date = new Date(),
    paginationOptions?: { page?: number; limit?: number; userType?: "farmer" | "customer" },
  ) {
    try {
      const { dayStartUtc, dayEndUtc } = getISTDayBoundaries(referenceDate);

      const [entries, dairySales] = await Promise.all([
        Entry.find({
          firm: firmId,
          date: { $gte: dayStartUtc, $lte: dayEndUtc },
        })
          .sort({ date: -1, createdAt: -1, _id: -1 })
          .populate([
            {
              path: "customer",
              select: ["_id", "name", "userType", "userCode"],
            },
          ]),
        DairySale.find({
          firm: firmId,
          date: { $gte: dayStartUtc, $lte: dayEndUtc },
        }).select(["weight", "rate", "amount", "date", "customerName"]).lean(),
      ]);

      let customerTotal = 0;
      let farmerTotal = 0;
      let farmerSaleTotal = 0;
      let farmerSaleWeight = 0;
      let customerWeight = 0;
      let farmerWeight = 0;
      let farmerFatSum = 0;
      let farmerEntryCount = 0;
      let customerEntryCount = 0;

      entries.forEach((entry: any) => {
        const weight = Number(entry.weight) || 0;
        const amount = Number(entry.amount) || 0;
        const fat = Number(entry.fat) || 0;
        const isSale = entry.entryType === "sale";

        if (entry.customer && entry.customer.userType === "customer") {
          customerEntryCount += 1;
          customerTotal += amount;
          customerWeight += weight;
        } else if (entry.customer && entry.customer.userType === "farmer") {
          farmerEntryCount += 1;
          if (isSale) {
            // Farmer milk sale is dairy revenue, NOT purchase cost
            farmerSaleTotal += amount;
            farmerSaleWeight += weight;
          } else {
            farmerTotal += amount;
            farmerWeight += weight;
            if (fat > 0) {
              farmerFatSum += (fat * weight);
            }
          }
        }
      });

      let dairySaleTotal = 0;
      let dairySaleWeight = 0;
      dairySales.forEach((sale: any) => {
        dairySaleTotal += Number(sale.amount) || 0;
        dairySaleWeight += Number(sale.weight) || 0;
      });

      const profitLoss = customerTotal - farmerTotal + dairySaleTotal + farmerSaleTotal;

      const totals = {
        customerTotal,
        farmerTotal,
        farmerSaleTotal,
        farmerSaleWeight,
        dairySaleTotal,
        dairySaleWeight,
        dairySaleCount: dairySales.length,
        customerWeight,
        farmerWeight,
        farmerFatSum,
        profitLoss,
        totalEntries: entries.length,
        farmerEntryCount,
        customerEntryCount,
      };

      const requestedUserType = paginationOptions?.userType;
      const filteredForPage =
        requestedUserType === "farmer" || requestedUserType === "customer"
          ? entries.filter((e: any) => e.customer?.userType === requestedUserType)
          : entries;

      const hasPagination =
        typeof paginationOptions?.page === "number" ||
        typeof paginationOptions?.limit === "number";

      if (hasPagination) {
        const page = Math.max(1, Math.floor(Number(paginationOptions?.page) || 1));
        const limit = Math.min(
          100,
          Math.max(1, Math.floor(Number(paginationOptions?.limit) || 20)),
        );
        const totalRecords = filteredForPage.length;
        const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
        const startIndex = (page - 1) * limit;
        const pagedEntries = filteredForPage.slice(startIndex, startIndex + limit);

        return {
          status: 200,
          entries: pagedEntries,
          totals,
          pagination: {
            page,
            limit,
            totalRecords,
            totalPages,
            hasNextPage: page < totalPages,
          },
        };
      }

      return { status: 200, entries: filteredForPage, totals };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
}
