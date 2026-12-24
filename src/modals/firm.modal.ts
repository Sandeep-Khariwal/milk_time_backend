import { model, Schema } from "mongoose";

interface FirmModel {
  _id: string;
  name: string;
  address: string;
  phoneNumber: string;
  admin: string;
  distributers: string[];
  customers: string[];
  farmers: string[];
  stocks: { _id?: any; item: string; quantity: number; price: number }[];
  subscriptionExp: Date;
  isDeleted?: boolean;
}
const firmSchema = new Schema<FirmModel>(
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
    address: {
      type: String,
      required: true,
      trim: true,
    },
    phoneNumber: {
      type: String,
      default: "",
    },
    admin: {
      type: String,
      default: "",
      ref: "user",
    },
    distributers: {
      type: [String],
      default: [],
      ref: "user",
    },
    customers: {
      type: [String],
      default: [],
      ref: "user",
    },
    farmers: {
      type: [String],
      default: [],
      ref: "user",
    },
    stocks: {
      type: [
        {
          item: {
            type: String,
          },
          quantity: {
            type: Number,
          },
          price: {
            type: Number,
          },
        },
      ],
      default: [],
    },
    subscriptionExp: {
      type: Date,
      default: new Date(),
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

export default model<FirmModel>("firm", firmSchema);
