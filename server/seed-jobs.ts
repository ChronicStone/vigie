/** The two queues of the demo shop that get stuck, as they would really: a worker dies with a parcel in its hands, and a provider takes fewer e-mails than the shop sends. */
export type Waits = { id: string; key: string; account: string; user: string; recorded: number };
export type Mail = Waits & { template: string; tries: number; next: number };
export type Sent = { did: "sent" } | { did: "refused"; next: number } | { did: "gave up" };

const MINUTE = 60_000;
/** After each try that fails. The fifth try is the last one. */
export const NEXT_TRY = [1, 5, 30, 120].map((minutes) => minutes * MINUTE);
const ALLOWED = 4;

/** Every mail goes when its moment comes. A provider that counts takes a few a minute, and refuses the others until later. */
export function mailQueue() {
  const waiting: Mail[] = [];
  let minute = 0;
  let sent = 0;
  return {
    waiting,
    run(until: number, counts: (at: number) => boolean, attempt: (mail: Mail, at: number, sent: Sent) => void) {
      const due = waiting.filter((mail) => mail.next <= until).toSorted((a, b) => a.next - b.next);
      for (const mail of due) {
        const at = mail.next;
        if (Math.floor(at / MINUTE) !== minute) [minute, sent] = [Math.floor(at / MINUTE), 0];
        const room = sent < Math.ceil(ALLOWED * ((at % MINUTE) / MINUTE));
        mail.tries++;
        const wait = NEXT_TRY[mail.tries - 1];
        if (!counts(at) || room) sent++;
        const result: Sent = !counts(at) || room ? { did: "sent" } : wait === undefined ? { did: "gave up" } : { did: "refused", next: at + wait * (0.9 + Math.random() * 0.2) };
        if (result.did === "refused") mail.next = result.next;
        else waiting.splice(waiting.indexOf(mail), 1);
        attempt(mail, at, result);
      }
    },
  };
}

/** Parcels wait behind the one that a worker took and never gave back. */
export const parcelQueue = () => ({ waiting: [] as Waits[] });
/** When each was paid, in minutes since that worker stopped. It holds the first. */
export const PARCELS = [0.1, 2.4, 4.1, 7.8, 9.2, 13.5, 16.3, 17.9, 21.6, 24.2, 28.7, 31.4, 34.9, 38.3];

export const oldest = (list: readonly Waits[], t: number) => (list.length ? Math.max(0, t - Math.min(...list.map(({ recorded }) => recorded))) / 1000 : 0);
