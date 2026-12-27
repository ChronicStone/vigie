import { defineRedactor } from "@vigiejs/sdk/v1";

/** Webhook and receipt links carry their secret in the path. */
export const secretLinks = defineRedactor({ name: "Secret links", paths: ["parcelo/webhooks", "receipt-links"] });
