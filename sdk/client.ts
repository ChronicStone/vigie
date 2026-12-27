/** One line in the types of your page, beside `vite/client`: what only the server may send does not compile there. */
declare global {
  namespace Vigie {
    interface Here { client: true }
  }
}
export {};
