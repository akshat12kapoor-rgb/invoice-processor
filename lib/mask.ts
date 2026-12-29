/** Senders and vendors are real people in a real company, so visitors see n•••@example.com. */
export const maskEmails = (text: string) => text.replace(/([A-Za-z0-9])[A-Za-z0-9._%+-]*@(?=[A-Za-z0-9])/g, "$1•••@");
