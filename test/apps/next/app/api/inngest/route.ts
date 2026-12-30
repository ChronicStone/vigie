import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { shipParcel } from "@/inngest/ship-parcel";

export const { GET, POST, PUT } = serve({ client: inngest, functions: [shipParcel] });
