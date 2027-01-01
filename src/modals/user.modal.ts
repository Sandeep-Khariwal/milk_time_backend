import { model, Schema } from "mongoose";

export interface DistributorPermissions {
  addMilkEntry: boolean;
  farmerPayment: boolean;
  customerPayment: boolean;
  editMilkEntry: boolean;
  viewStocks: boolean;
  manageStocks: boolean;
  createUsers: boolean;
  editRates: boolean;
}

interface UserModel {
  _id: string;
  name: string;
  phoneNumber: string;
  email?: string;
  emailVerified?: boolean;
  userType: string;
  token: string;
  password: string;
  firmId: string;
  userCode: string;
  hisabCycleDays?: number;
  isDeleted: boolean;
  isActive?: boolean;
  tokenVersion?: number;
  permissions?: DistributorPermissions;

  // fields for customers
  earnings?: number;
  buffaloRate?: number;
  cowRate?: number;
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
  milkEntry?: string[];
  history?: string[];

  purchasedItem?: { item: string; quantity: number; amount: number }[];
}
const userSchema = new Schema<UserModel>(
  {
    _id: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      default: "",
    },
    phoneNumber: {
      type: String,
      default: "",
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    earnings: {
      type: Number,
    },
    token: {
      type: String,
      default: "",
    },
    password: {
      type: String,
      default: "",
    },
    firmId: {
      type: String,
      default: "",
      ref: "firm",
    },
    userCode: {
      type: String,
      default: "",
    },
    hisabCycleDays: {
      type: Number,
    },
    buffaloRate: {
      type: Number,
      default: 0,
    },
    cowRate: {
      type: Number,
      default: 0,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    permissions: {
      type: {
        addMilkEntry: { type: Boolean, default: false },
        farmerPayment: { type: Boolean, default: false },
        customerPayment: { type: Boolean, default: false },
        editMilkEntry: { type: Boolean, default: false },
        viewStocks: { type: Boolean, default: false },
        manageStocks: { type: Boolean, default: false },
        createUsers: { type: Boolean, default: false },
        editRates: { type: Boolean, default: false },
      },
      default: () => ({
        addMilkEntry: false,
        farmerPayment: false,
        customerPayment: false,
        editMilkEntry: false,
        viewStocks: false,
        manageStocks: false,
        createUsers: false,
        editRates: false,
      }),
    },
    userType: {
      type: String,
      default: "",
    },
    purchasedItem: {
      type: [
        {
          item: {
            type: String,
          },
          quantity: {
            type: Number,
          },
          amount: {
            type: Number,
          },
        },
      ],
      default: [],
    },
    cowMilk: {
      type: {
        activeCowMilk: {
          type: Boolean,
          default: false,
        },
        fixedAmount: {
          type: Boolean,
          default: false,
        },
        fatAmount: {
          type: Boolean,
          default: false,
        },
        snfAmount: {
          type: Boolean,
          default: false,
        },
        morningTimeMilk: {
          type: Boolean,
          default: false,
        },
        eveningTimeMilk: {
          type: Boolean,
          default: false,
        },
      },
    },
    buffaloMilk: {
      type: {
        activeBuffaloMilk: {
          type: Boolean,
          default: false,
        },
        fixedAmount: {
          type: Boolean,
          default: false,
        },
        fatAmount: {
          type: Boolean,
          default: false,
        },
        snfAmount: {
          type: Boolean,
          default: false,
        },
        morningTimeMilk: {
          type: Boolean,
          default: false,
        },
        eveningTimeMilk: {
          type: Boolean,
          default: false,
        },
      },
    },
    dailyMilkWeight: {
      type: {
        cow: {
          type: Number,
          default: 0,
        },
        buffalo: {
          type: Number,
          default: 0,
        },
      },
      default: () => ({ cow: 0, buffalo: 0 }),
    },
    milkEntry: {
      type: [String],
      default: [],
      ref: "entry",
    },
    history: {
      type: [String],
      default: [],
      ref: "history",
    }
  },
  { timestamps: true },
);

// Safe partial unique index: ignores existing users with missing or empty email
userSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: "string", $gt: "" } },
  },
);

export default model<UserModel>("user", userSchema);
