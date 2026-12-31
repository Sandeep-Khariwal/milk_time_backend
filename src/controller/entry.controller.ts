import { Request, Response } from "express";
import { EntryService } from "../services/entry.service";
import { UserService } from "../services/user.service";
import { FirmService } from "../services/firm.service";
import { getISTDateString, getISTDayBoundaries, parseISTDateParam } from "../helper/helperFunctions";
import { clientRequest } from "../middleware/jwtToken";
import User from "../modals/user.modal";
import Entry from "../modals/entries.modal";

// In-memory idempotency cache for bulk submissions (5-minute TTL)
const BULK_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;
const bulkIdempotencyCache = new Map<string, { timestamp: number; statusCode: number; body: any }>();

const pruneBulkIdempotencyCache = () => {
  const now = Date.now();
  for (const [key, value] of bulkIdempotencyCache.entries()) {
    if (now - value.timestamp > BULK_IDEMPOTENCY_TTL_MS) {
      bulkIdempotencyCache.delete(key);
    }
  }
};

export const CreateEntry = async (req: Request, res: Response) => {
  const data = req.body;
  const entryService = new EntryService();
  const userService = new UserService();

  let response: any;

  if (data._id) {
    response = await entryService.editEntry(data);
  } else {
    response = await entryService.createEntry(data);
  }

  if (response["status"] === 200) {
    if (data._id) {
      const actualAmount = response["actualAmount"];
      // update earnings in user
      await userService.addEarnings(data.customer, actualAmount);
      res.status(response["status"]).json({
        status: response["status"],
        message: response["message"],
      });
    } else {
      const entry = response["entry"];
      const isFarmerSale =
        entry.entryType === "sale" && response["targetUserType"] === "farmer";
      const earningsDelta = isFarmerSale ? -Number(entry.amount) : Number(entry.amount);

      // update entry id in customer/farmer
      await userService.addEntryId(data.customer, entry._id);
      // update earnings in user (negative for farmer milk sale)
      await userService.addEarnings(data.customer, earningsDelta);

      res.status(response["status"]).json({
        status: response["status"],
        data: response["entry"],
        message: response["message"],
      });
    }
  } else {
    res
      .status(response["status"])
      .json({ status: response["status"], message: response["message"] });
  }
};

export const CreateBulkEntries = async (req: Request, res: Response): Promise<void> => {
  const customReq = req as clientRequest;
  const authFirmId = String(customReq.user?.firmId || "");

  if (!authFirmId) {
    res.status(401).json({
      success: false,
      status: 401,
      message: "Authentication required. Please log in.",
      data: null,
    });
    return;
  }

  const { entries, userType, date, requestId } = req.body || {};

  if (requestId && typeof requestId === "string" && requestId.trim()) {
    pruneBulkIdempotencyCache();
    const cacheKey = `${authFirmId}:${requestId.trim()}`;
    const cached = bulkIdempotencyCache.get(cacheKey);
    if (cached) {
      res.status(cached.statusCode).json(cached.body);
      return;
    }
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    res.status(400).json({
      success: false,
      status: 400,
      message: "Please provide at least one milk entry row.",
      data: null,
    });
    return;
  }

  if (userType !== "farmer" && userType !== "customer") {
    res.status(400).json({
      success: false,
      status: 400,
      message: 'Invalid userType. Allowed values are "farmer" or "customer".',
      data: null,
    });
    return;
  }

  const entryService = new EntryService();
  const userService = new UserService();

  const saved: any[] = [];
  const duplicates: any[] = [];
  const skipped: any[] = [];
  const failed: any[] = [];
  const seenBatchKeys = new Set<string>();

  for (let i = 0; i < entries.length; i++) {
    const row = entries[i] || {};
    const rowCustomerId = String(row.customer || "").trim();
    const rowName = String(row.name || rowCustomerId || `Row ${i + 1}`);

    try {
      if (!rowCustomerId) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: rowName,
          reason: "Missing user ID.",
        });
        continue;
      }

      const targetUser = await User.findById(rowCustomerId)
        .select(["_id", "name", "userType", "firmId", "isActive", "isDeleted"])
        .lean();

      if (!targetUser || targetUser.isDeleted) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: rowName,
          reason: "User not found.",
        });
        continue;
      }

      if (String(targetUser.firmId) !== authFirmId) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          reason: "User does not belong to your firm.",
        });
        continue;
      }

      if (targetUser.userType !== userType) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          reason: `User is not a ${userType}.`,
        });
        continue;
      }

      if (targetUser.isActive === false) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          reason: "Account is inactive.",
        });
        continue;
      }

      const rowDateRaw = row.date || date;
      const parsedRowDate = rowDateRaw ? new Date(rowDateRaw) : new Date();
      if (isNaN(parsedRowDate.getTime())) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          reason: "Invalid entry date.",
        });
        continue;
      }

      const normalizedShift: "M" | "E" = row.timeZone === "M" ? "M" : "E";
      const rowEntryType = row.entryType ?? "purchase";
      if (rowEntryType !== "purchase" && rowEntryType !== "sale") {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          reason: 'Invalid entryType. Allowed values are "purchase" or "sale".',
        });
        continue;
      }

      const istDateKey = getISTDateString(parsedRowDate);
      const batchKey = `${rowCustomerId}|${istDateKey}|${normalizedShift}|${rowEntryType}`;
      if (seenBatchKeys.has(batchKey)) {
        const dupInfo = {
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          date: istDateKey,
          timeZone: normalizedShift,
          code: "DUPLICATE_ENTRY",
          reason: "Duplicate entry in the same request for this date and shift.",
        };
        duplicates.push(dupInfo);
        skipped.push(dupInfo);
        failed.push(dupInfo);
        continue;
      }

      // Check existing entry in DB for same firm, person, IST business date, shift, and entryType
      const { dayStartUtc, dayEndUtc } = getISTDayBoundaries(parsedRowDate);
      const shiftValues =
        normalizedShift === "M" ? ["M", "Morning"] : ["E", "Evening"];
      const existingEntry = await Entry.findOne({
        firm: authFirmId,
        customer: rowCustomerId,
        date: { $gte: dayStartUtc, $lte: dayEndUtc },
        timeZone: { $in: shiftValues },
        ...(rowEntryType === "sale"
          ? { entryType: "sale" }
          : { $or: [{ entryType: "purchase" }, { entryType: { $exists: false } }, { entryType: null }] }),
      })
        .select(["_id"])
        .lean();

      if (existingEntry) {
        seenBatchKeys.add(batchKey);
        const dupInfo = {
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          date: istDateKey,
          timeZone: normalizedShift,
          code: "DUPLICATE_ENTRY",
          reason: "Entry already exists for this date and shift.",
        };
        duplicates.push(dupInfo);
        skipped.push(dupInfo);
        failed.push(dupInfo);
        continue;
      }

      const createResult = await entryService.createEntry({
        weight: Number(row.weight),
        fat: Number(row.fat) || 0,
        snf: Number(row.snf) || 0,
        clr: Number(row.clr) || 0,
        rate: Number(row.rate),
        amount: Number(row.amount),
        customer: rowCustomerId,
        firm: authFirmId,
        timeZone: normalizedShift,
        isBuffalo: Boolean(row.isBuffalo),
        date: parsedRowDate,
        entryType: rowEntryType,
      });

      if (createResult.status !== 200 || !createResult.entry) {
        failed.push({
          index: i,
          customer: rowCustomerId,
          name: targetUser.name || rowName,
          date: istDateKey,
          timeZone: normalizedShift,
          reason: createResult.message || "Failed to save entry.",
        });
        continue;
      }

      seenBatchKeys.add(batchKey);

      const savedEntry = createResult.entry;
      const isFarmerSale =
        savedEntry.entryType === "sale" && targetUser.userType === "farmer";
      const earningsDelta = isFarmerSale
        ? -Number(savedEntry.amount)
        : Number(savedEntry.amount);

      await userService.addEntryId(rowCustomerId, savedEntry._id);
      await userService.addEarnings(rowCustomerId, earningsDelta);

      saved.push({
        index: i,
        customer: rowCustomerId,
        name: targetUser.name || rowName,
        date: istDateKey,
        timeZone: normalizedShift,
        entry: savedEntry,
      });
    } catch (err: any) {
      failed.push({
        index: i,
        customer: rowCustomerId,
        name: rowName,
        reason: err?.message || "Unexpected error while saving entry.",
      });
    }
  }

  const savedCount = saved.length;
  const duplicateCount = duplicates.length;
  const skippedCount = skipped.length;
  const failedCount = failed.length;
  const totalSubmitted = entries.length;

  const statusCode =
    savedCount === 0 ? 400 : failedCount === 0 ? 200 : 207;

  const message =
    savedCount === 0
      ? duplicateCount === totalSubmitted && duplicateCount > 0
        ? `All ${duplicateCount} selected entr${duplicateCount === 1 ? "y already exists" : "ies already exist"}.`
        : "No entries were saved. Please fix the highlighted rows and try again."
      : failedCount === 0
        ? `Successfully saved ${savedCount} entr${savedCount === 1 ? "y" : "ies"}.`
        : duplicateCount > 0
          ? `Saved ${savedCount} of ${totalSubmitted} entries. ${duplicateCount} duplicate/skipped, ${failedCount - duplicateCount} failed.`
          : `Saved ${savedCount} of ${totalSubmitted} entries. ${failedCount} failed.`;

  const body = {
    success: savedCount > 0,
    status: statusCode,
    message,
    data: {
      saved,
      duplicates,
      skipped,
      failed,
      savedCount,
      duplicateCount,
      skippedCount,
      failedCount,
      totalSubmitted,
    },
  };

  if (requestId && typeof requestId === "string" && requestId.trim() && savedCount > 0) {
    const cacheKey = `${authFirmId}:${requestId.trim()}`;
    bulkIdempotencyCache.set(cacheKey, {
      timestamp: Date.now(),
      statusCode,
      body,
    });
  }

  res.status(statusCode).json(body);
};

export const GetUserEntries = async (req: Request, res: Response) => {
  const { id } = req.params;
  const data = req.query;
  const entriesService = new EntryService();

  const resp = await entriesService.getEntriesByIds(id, data);

  if (resp["status"] === 200) {
    res.status(200).json({
      status: 200,
      data: resp["entries"],
    });
  } else {
    const errStatus = resp["status"] || 500;
    res.status(errStatus).json({
      success: false,
      status: errStatus,
      message: resp["message"] || "Unable to fetch entries.",
      data: null,
    });
  }
};
export const GetTodayAllEntries = async (req: Request, res: Response) => {
  const { id } = req.params;
  const dateParam = typeof req.query.date === "string" ? req.query.date : undefined;

  let referenceDate = new Date();
  let selectedDate = getISTDateString(referenceDate);

  if (dateParam && dateParam.trim() !== "") {
    const parsed = parseISTDateParam(dateParam);
    if (!parsed.valid || !parsed.referenceDate || !parsed.istDateString) {
      res.status(400).json({
        success: false,
        status: 400,
        message: "Invalid date format. Please use YYYY-MM-DD.",
        data: null,
      });
      return;
    }
    referenceDate = parsed.referenceDate;
    selectedDate = parsed.istDateString;
  }

  const entriesService = new EntryService();
  const firmService = new FirmService();
  const userService = new UserService();

  const rawPage = req.query.page;
  const rawLimit = req.query.limit;
  const rawUserType = typeof req.query.userType === "string" ? req.query.userType : undefined;

  const paginationOptions =
    rawPage !== undefined || rawLimit !== undefined || rawUserType !== undefined
      ? {
          page: rawPage !== undefined ? Number(rawPage) : undefined,
          limit: rawLimit !== undefined ? Number(rawLimit) : undefined,
          userType:
            rawUserType === "farmer" || rawUserType === "customer"
              ? (rawUserType as "farmer" | "customer")
              : undefined,
        }
      : undefined;

  const response = await entriesService.getTodayEntriesByCustomer(
    id,
    referenceDate,
    paginationOptions,
  );
  const firmResp = await firmService.getFirmInfoById(id);
  const userResp = await userService.getAllUsers(id);

  if (response["status"] === 200 && firmResp["status"] === 200 && userResp["status"] === 200) {
    const users = {
      ...firmResp["firmInfo"],
      farmers: userResp["data"].farmers,
    };

    res.status(200).json({
      status: 200,
      selectedDate,
      data: response["entries"],
      firmInfo: users,
      totals: response["totals"],
      ...(response["pagination"] ? { pagination: response["pagination"] } : {}),
    });
  } else {
    const errStatus =
      response["status"] !== 200
        ? response["status"]
        : firmResp["status"] !== 200
          ? firmResp["status"]
          : userResp["status"];
    const errMsg =
      response["status"] !== 200
        ? response["message"]
        : firmResp["status"] !== 200
          ? firmResp["message"]
          : userResp["message"];
    res.status(errStatus || 500).json({
      success: false,
      status: errStatus || 500,
      message: errMsg || "Unable to fetch daily entries.",
      data: null,
    });
  }
};

const MAX_PREFILL_USER_IDS = 500;

/**
 * POST /api/v1/entry/latest-prefill
 * Efficient single-aggregation endpoint returning each user's most recent previous
 * milk entry strictly before `beforeDate` (respecting firm isolation, userType,
 * entryType, and cow/buffalo selection).
 * Never copies _id, amount, or firm.
 */
export const GetLatestEntriesForPrefill = async (req: clientRequest, res: Response) => {
  try {
    const trustedFirmId = String(req.user?.firmId || "");
    if (!trustedFirmId) {
      res.status(403).json({
        success: false,
        status: 403,
        message: "Forbidden: Unable to determine authorized firm.",
        data: null,
      });
      return;
    }

    const rawUserIds = req.body?.userIds;
    const rawUserType = req.body?.userType;
    const rawEntryType = req.body?.entryType === "sale" ? "sale" : "purchase";
    const rawBeforeDate = req.body?.beforeDate;

    if (!Array.isArray(rawUserIds) || rawUserIds.length === 0) {
      res.status(200).json({
        success: true,
        status: 200,
        data: { prefill: {} },
      });
      return;
    }

    if (rawUserIds.length > MAX_PREFILL_USER_IDS) {
      res.status(400).json({
        success: false,
        status: 400,
        message: `Too many userIds (max ${MAX_PREFILL_USER_IDS}).`,
        data: null,
      });
      return;
    }

    if (rawUserType !== "farmer" && rawUserType !== "customer") {
      res.status(400).json({
        success: false,
        status: 400,
        message: "Invalid userType. Must be 'farmer' or 'customer'.",
        data: null,
      });
      return;
    }

    const cleanedIds = [
      ...new Set(
        rawUserIds
          .map((id: any) => (typeof id === "string" ? id.trim() : ""))
          .filter(Boolean),
      ),
    ];

    if (cleanedIds.length === 0) {
      res.status(200).json({
        success: true,
        status: 200,
        data: { prefill: {} },
      });
      return;
    }

    // Strict firm & userType validation — never leak cross-firm or mixed-role records
    const validUsers = await User.find({
      _id: { $in: cleanedIds },
      firmId: trustedFirmId,
      userType: rawUserType,
      isDeleted: false,
    })
      .select(["_id"])
      .lean();

    const validUserIds = validUsers.map((u: any) => String(u._id));
    if (validUserIds.length === 0) {
      res.status(200).json({
        success: true,
        status: 200,
        data: { prefill: {} },
      });
      return;
    }

    const matchStage: Record<string, any> = {
      firm: trustedFirmId,
      customer: { $in: validUserIds },
    };

    if (rawEntryType === "sale") {
      matchStage.entryType = "sale";
    } else {
      // Legacy purchase entries may omit entryType
      matchStage.$or = [
        { entryType: "purchase" },
        { entryType: { $exists: false } },
        { entryType: null },
      ];
    }

    if (typeof rawBeforeDate === "string" && rawBeforeDate.trim() !== "") {
      const cutoff = new Date(rawBeforeDate);
      if (Number.isNaN(cutoff.getTime())) {
        res.status(400).json({
          success: false,
          status: 400,
          message: "Invalid beforeDate format.",
          data: null,
        });
        return;
      }
      matchStage.date = { $lt: cutoff };
    }

    const aggregated = await Entry.aggregate([
      { $match: matchStage },
      { $sort: { date: -1, createdAt: -1 } },
      {
        $group: {
          _id: {
            customer: "$customer",
            isBuffalo: { $ifNull: ["$isBuffalo", false] },
          },
          weight: { $first: "$weight" },
          fat: { $first: "$fat" },
          snf: { $first: "$snf" },
          rate: { $first: "$rate" },
          isBuffalo: { $first: { $ifNull: ["$isBuffalo", false] } },
          entryType: { $first: { $ifNull: ["$entryType", "purchase"] } },
          date: { $first: "$date" },
        },
      },
    ]);

    const prefill: Record<
      string,
      { latest: any | null; cow: any | null; buffalo: any | null }
    > = {};

    for (const row of aggregated) {
      const userId = String(row._id?.customer || "");
      if (!userId) continue;

      const snapshot = {
        weight: row.weight ?? "",
        fat: row.fat ?? "",
        snf: row.snf ?? "",
        rate: row.rate ?? "",
        isBuffalo: Boolean(row.isBuffalo),
        entryType: row.entryType === "sale" ? "sale" : "purchase",
        date: row.date || null,
      };

      if (!prefill[userId]) {
        prefill[userId] = { latest: null, cow: null, buffalo: null };
      }

      if (snapshot.isBuffalo) {
        prefill[userId].buffalo = snapshot;
      } else {
        prefill[userId].cow = snapshot;
      }

      const currentLatest = prefill[userId].latest;
      if (
        !currentLatest ||
        (snapshot.date &&
          (!currentLatest.date ||
            new Date(snapshot.date).getTime() > new Date(currentLatest.date).getTime()))
      ) {
        prefill[userId].latest = snapshot;
      }
    }

    res.status(200).json({
      success: true,
      status: 200,
      data: { prefill },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      status: 500,
      message: error?.message || "Unable to fetch latest entries for prefill.",
      data: null,
    });
  }
};
