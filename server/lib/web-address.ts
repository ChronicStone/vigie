/** An address that telemetry gives and a button opens: a page of the web, never a script. */
export const webAddress = (said: string | null | undefined) => (said && /^https?:\/\//i.test(said) ? said : null);
