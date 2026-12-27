import { config } from "../config.ts";

export const canSendMail = () => Boolean(config.smtpUrl);

/** `id`: a mail sent again under the same one is the same mail, and a mailbox shows it once. */
export async function sendMail({ id, ...mail }: { to: string; subject: string; text: string; html?: string; id?: string }, { silence = 15_000 }: { silence?: number } = {}) {
  if (!canSendMail()) throw new Error("E-mail needs VIGIE_SMTP_URL");
  const { createTransport } = await import("nodemailer");
  // A server that goes silent is hung up on, so a mail given up on here never leaves later.
  const limits = { connectionTimeout: silence, greetingTimeout: silence, socketTimeout: silence, dnsTimeout: silence };
  await createTransport({ url: config.smtpUrl, ...limits }).sendMail({ from: config.mailFrom, ...(id && { messageId: `<${id}@${new URL(config.publicUrl).hostname}>` }), ...mail });
}
