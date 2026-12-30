/**
 * Templates M06: a firm template about documents (its name says so) is suggested first; a
 * signature request is Firm Sign's, not a document message.
 */
export const isDocumentMessage = (name: string) =>
  /document/i.test(name) && !/signature/i.test(name);
