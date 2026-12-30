import { vigieInngest } from "@vigiejs/sdk/inngest";
import { Inngest } from "inngest";

export const inngest = new Inngest({ id: "shop", middleware: [vigieInngest()] });
