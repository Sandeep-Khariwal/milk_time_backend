import { randomUUID } from "crypto";
import mongoose from "mongoose";
import Firm from "../modals/firm.modal";
import User from "../modals/user.modal";
import Entry from "../modals/entries.modal";
import History from "../modals/history.modal";
import DairySale from "../modals/dairySale.model";
import Payment from "../modals/payment.model";
import MilkRateChart from "../modals/milkRate.modal";
import Bookkeeping from "../modals/bookkeeping.model";

export class FirmService {
  public async createFirm(data: {
    name: string;
    state: string;
    city: string;
    address: string;
    admin: string;
  }) {
    try {
      const trimmedState =
        typeof data.state === "string" ? data.state.trim() : "";
      const trimmedCity =
        typeof data.city === "string" ? data.city.trim() : "";
      const trimmedAddress =
        typeof data.address === "string" ? data.address.trim() : "";

      if (!trimmedState || trimmedState.length > 100) {
        return { status: 400, message: "Valid state is required (max 100 characters)." };
      }
      if (!trimmedCity || trimmedCity.length > 100) {
        return { status: 400, message: "Valid city is required (max 100 characters)." };
      }
      if (!trimmedAddress || trimmedAddress.length > 500) {
        return { status: 400, message: "Valid full address is required (max 500 characters)." };
      }

      const firm = new Firm();
      firm._id = `FIRM-${randomUUID()}`;
      firm.name = data.name;
      firm.state = trimmedState;
      firm.city = trimmedCity;
      firm.address = trimmedAddress;
      firm.admin = data.admin;

      const subscriptionExp = new Date();
      subscriptionExp.setHours(0, 0, 0, 0);

      firm.subscriptionExp = subscriptionExp;

      const savedFirm = await firm.save();

      return { status: 200, firm: savedFirm, message: "Firm Created!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async updateFirmName(id: string, name: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $set: { name: name },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "name updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async getFirmInfoById(id: string) {
    try {
      const firm = await Firm.findById(id);

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      const firmInfo = {
        customers: firm.customers.length,
        farmers: firm.farmers.length,
        stocks: firm.stocks.length,
        distributers: firm.distributers.length,
      };

      return { status: 200, firmInfo };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async addNewCustomer(id: string, cId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $push: { customers: cId },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async removeCustomer(id: string, cId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $pull: { customers: cId },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "Updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async removeDistributer(id: string, dId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $pull: { distributers: dId },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "Updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async addNewDistributer(id: string, dId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $push: { distributers: dId },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "Updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async addNewFarmer(id: string, fId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(id, {
        $push: { farmers: fId },
      });

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return { status: 200, message: "Updated successfully!!" };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async addNewStock(
    id: string,
    data: {
      item: string;
      quantity: number;
      price: number;
    },
  ) {
    try {
      const trimmedItem = String(data.item || "").trim();
      if (!trimmedItem) {
        return { status: 400, message: "Item name is required" };
      }
      const quantity = Number(data.quantity) || 0;
      const price = Number(data.price) || 0;

      // Check if firm exists
      const firm = await Firm.findById(id);
      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      const escapedItem = trimmedItem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const itemRegex = new RegExp(`^${escapedItem}$`, "i");

      const existingStock = firm.stocks?.find(
        (s: any) => s.item && s.item.trim().toLowerCase() === trimmedItem.toLowerCase(),
      );

      let updatedFirm;
      if (existingStock) {
        // If stock item already exists, follow existing business logic: increment quantity and update price
        updatedFirm = await Firm.findOneAndUpdate(
          { _id: id, "stocks._id": (existingStock as any)._id },
          {
            $inc: { "stocks.$.quantity": quantity },
            $set: { "stocks.$.price": price },
          },
          { new: true },
        );
      } else {
        // Atomically push the new stock item ONLY IF no matching item was concurrently added
        updatedFirm = await Firm.findOneAndUpdate(
          {
            _id: id,
            stocks: { $not: { $elemMatch: { item: itemRegex } } },
          },
          {
            $push: {
              stocks: {
                item: trimmedItem,
                quantity: quantity,
                price: price,
              },
            },
          },
          { new: true },
        );

        // If a concurrent request created the stock item during the race window, atomically increment it
        if (!updatedFirm) {
          updatedFirm = await Firm.findOneAndUpdate(
            { _id: id, "stocks.item": itemRegex },
            {
              $inc: { "stocks.$.quantity": quantity },
              $set: { "stocks.$.price": price },
            },
            { new: true },
          );
        }
      }

      if (!updatedFirm) {
        return { status: 500, message: "Failed to update firm stocks" };
      }

      return {
        status: 200,
        stocks: updatedFirm.stocks,
        message: "Stocks created successfully!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async editStock(
    id: string,
    data: {
      item: string;
      quantity: number;
      price: number;
      _id: string;
    },
  ) {
    try {
      const trimmedItem = String(data.item || "").trim();
      const quantity = Number(data.quantity);
      const price = Number(data.price);

      const firm = await Firm.findOneAndUpdate(
        { _id: id, "stocks._id": data._id },
        {
          $set: {
            "stocks.$.item": trimmedItem,
            "stocks.$.quantity": quantity,
            "stocks.$.price": price,
          },
        },
        { new: true },
      );

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return {
        status: 200,
        stocks: firm.stocks,
        message: "Stocks created successfully!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
  public async deleteStock(firmId: string, stockId: string) {
    try {
      const firm = await Firm.findByIdAndUpdate(
        firmId,
        {
          $pull: { stocks: { _id: stockId } }, // remove matching stock
        },
        { new: true },
      );

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return {
        status: 200,
        stocks: firm.stocks,
        message: "Stock deleted successfully!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getAllStock(id: string) {
    try {
      const firm = await Firm.findById(id);

      if (!firm) {
        return { status: 404, message: "Firm not found!!" };
      }

      return {
        status: 200,
        stocks: firm.stocks,
        message: "Stocks fetch successfully!!",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async addStock(
    firmId: string,
    quantity: number,
    stockId?: string,
    item?: string,
  ) {
    try {
      // Must have either stockId OR item
      if (!stockId && !item) {
        return {
          status: 400,
          message: "Please provide stockId or item name",
        };
      }

      // Build match query
      const stockMatch: any = stockId
        ? { "stocks._id": stockId }
        : { "stocks.item": item };

      // Step 1: Check firm + stock exists
      const firm = await Firm.findOne(
        {
          _id: firmId,
          ...stockMatch,
        },
        { "stocks.$": 1 },
      );

      if (!firm) {
        return {
          status: 404,
          message: "Firm or Stock not found!!",
        };
      }

      // Step 2: Increase quantity
      const updatedFirm = await Firm.findOneAndUpdate(
        {
          _id: firmId,
          ...stockMatch,
        },
        {
          $inc: {
            "stocks.$.quantity": quantity,
          },
        },
        { new: true },
      );

      return {
        status: 200,
        stocks: updatedFirm?.stocks,
        message: "Stock increased successfully!!",
      };
    } catch (error: any) {
      return {
        status: 500,
        message: error.message,
      };
    }
  }
 
public async saleStock(id: string, stockId: string, quantity: number) {
  try {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return {
        status: 400,
        message: "Quantity must be greater than 0",
      };
    }

    const firm = await Firm.findOneAndUpdate(
      {
        _id: id,
        stocks: {
          $elemMatch: {
            _id: stockId,
            // quantity: { $gte: quantity },
          },
        },
      },
      {
        $inc: {
          "stocks.$.quantity": -quantity,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!firm) {
      // Check why the update filter didn't match.
      const existingFirm = await Firm.findById(id);

      if (!existingFirm) {
        return {
          status: 404,
          message: "Firm not found",
        };
      }

      const existingStock = existingFirm.stocks.find(
        (s: any) => s._id.toString() === stockId
      );

      if (!existingStock) {
        return {
          status: 404,
          message: "Stock not found",
        };
      }

      return {
        status: 400,
        message: `Insufficient stock. Available: ${existingStock.quantity}`,
      };
    }

    const stock = firm.stocks.find(
      (s: any) => s._id.toString() === stockId
    );

    return {
      status: 200,
      stock,
      stocks: firm.stocks,
      message: "Stock updated successfully!",
    };
  } catch (error: any) {
    console.error("saleStock error:", error);

    return {
      status: 500,
      message: error.message,
    };
  }
}


  public async updateSubscription(id: string, months: number) {
    try {
      const firm = await Firm.findById(id);

      if (!firm) {
        return { status: 404, message: "Firm not found" };
      }

      // Use existing expiry date if available, else current date
      let subscriptionExp = firm.subscriptionExp
        ? new Date(firm.subscriptionExp)
        : new Date();

      console.log("months : ", months, typeof months);

      // Add months
      subscriptionExp.setMonth(subscriptionExp.getMonth() + Number(months));

      // Optional: set expiry to end of day
      subscriptionExp.setHours(23, 59, 59, 999);

      // Update DB
      firm.subscriptionExp = subscriptionExp;
      await firm.save();

      return {
        status: 200,
        message: "Subscription updated successfully",
        data: subscriptionExp,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getFirmDependencyCounts(firmId: string) {
    const firmUsers = await User.find({ firmId }).select(["_id", "userType", "isDeleted"]).lean();
    const userIds = firmUsers.map((u: any) => String(u._id));
    const nonAdminCount = firmUsers.filter(
      (u: any) => u.userType !== "admin" && !u.isDeleted,
    ).length;

    const [
      entries,
      histories,
      dairySales,
      payments,
      rateCharts,
      bookkeeping,
    ] = await Promise.all([
      Entry.countDocuments({ firm: firmId }),
      History.countDocuments({ firm: firmId }),
      DairySale.countDocuments({ firm: firmId }),
      Payment.countDocuments({ firm: firmId }),
      MilkRateChart.countDocuments({ firmId }),
      userIds.length > 0
        ? Bookkeeping.countDocuments({ userId: { $in: userIds } })
        : Promise.resolve(0),
    ]);

    const totalDependencies =
      entries + histories + dairySales + payments + rateCharts + bookkeeping + nonAdminCount;

    return {
      entries,
      histories,
      dairySales,
      payments,
      rateCharts,
      bookkeeping,
      nonAdminUsers: nonAdminCount,
      totalDependencies,
    };
  }

  public async safeDeleteFirm(firmId: string, requesterFirmId: string) {
    try {
      if (String(firmId) === String(requesterFirmId)) {
        return {
          status: 403,
          message: "You cannot delete your own Super Admin firm.",
        };
      }

      const firm = await Firm.findOne({ _id: firmId, isDeleted: { $ne: true } });
      if (!firm) {
        return { status: 404, message: "Firm not found." };
      }

      const deps = await this.getFirmDependencyCounts(firmId);
      if (deps.totalDependencies > 0) {
        return {
          status: 409,
          message:
            "Cannot delete this firm because financial or business records already exist.",
          dependencies: deps,
        };
      }

      // Soft-delete firm and its admin user inside a transaction where supported
      let usedTransaction = false;
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          usedTransaction = true;
          await Firm.findByIdAndUpdate(
            firmId,
            { $set: { isDeleted: true } },
            { session },
          );
          await User.updateMany(
            { firmId },
            { $set: { isDeleted: true, isActive: false } },
            { session },
          );
        });
      } catch (txErr: any) {
        const msg = String(txErr?.message || "");
        if (
          msg.includes("Transaction numbers") ||
          msg.includes("replica set") ||
          txErr?.code === 20
        ) {
          // Standalone MongoDB fallback (only when replica-set transactions are unsupported)
          await Firm.findByIdAndUpdate(firmId, { $set: { isDeleted: true } });
          await User.updateMany(
            { firmId },
            { $set: { isDeleted: true, isActive: false } },
          );
        } else {
          throw txErr;
        }
      } finally {
        await session.endSession();
      }

      return {
        status: 200,
        usedTransaction,
        message: "Firm deleted successfully.",
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }

  public async getAllFirms(requesterFirmId?: string) {
    try {
      const firms: any[] = await Firm.find({ isDeleted: { $ne: true } })
        .select(["_id", "name", "admin", "subscriptionExp", "address"])
        .populate([
          {
            path: "admin",
            select: ["_id", "name", "phoneNumber"],
          },
        ])
        .sort({ createdAt: -1 })
        .lean();

      const firmIds = firms.map((f) => String(f._id));
      const [
        entryFirms,
        historyFirms,
        saleFirms,
        paymentFirms,
        chartFirms,
        nonAdminUsers,
        allFirmUsers,
      ] = await Promise.all([
        Entry.distinct("firm", { firm: { $in: firmIds } }),
        History.distinct("firm", { firm: { $in: firmIds } }),
        DairySale.distinct("firm", { firm: { $in: firmIds } }),
        Payment.distinct("firm", { firm: { $in: firmIds } }),
        MilkRateChart.distinct("firmId", { firmId: { $in: firmIds } }),
        User.distinct("firmId", {
          firmId: { $in: firmIds },
          userType: { $ne: "admin" },
          isDeleted: false,
        }),
        User.find({ firmId: { $in: firmIds } }).select(["_id", "firmId"]).lean(),
      ]);

      const blockedSet = new Set<string>([
        ...entryFirms.map(String),
        ...historyFirms.map(String),
        ...saleFirms.map(String),
        ...paymentFirms.map(String),
        ...chartFirms.map(String),
        ...nonAdminUsers.map(String),
      ]);

      const allUserIds = allFirmUsers.map((u: any) => String(u._id));
      if (allUserIds.length > 0) {
        const bkUserIds = await Bookkeeping.distinct("userId", {
          userId: { $in: allUserIds },
        });
        const bkSet = new Set(bkUserIds.map(String));
        for (const u of allFirmUsers as any[]) {
          if (bkSet.has(String(u._id))) {
            blockedSet.add(String(u.firmId));
          }
        }
      }

      const enriched = firms.map((f) => {
        const idStr = String(f._id);
        const isOwnFirm = requesterFirmId ? idStr === String(requesterFirmId) : false;
        return {
          ...f,
          address: f.address || "",
          isOwnFirm,
          isDeletable: !isOwnFirm && !blockedSet.has(idStr),
        };
      });

      return {
        status: 200,
        firms: enriched,
      };
    } catch (error: any) {
      return { status: 500, message: error.message };
    }
  }
}
