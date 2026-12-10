/**
 * Email domains for ITERA guest access (D-19). Same rule as private.email_in_domain() in the database:
 * the email's domain is the rule's domain or a subdomain of it ("x@if.itera.ac.id" is in "itera.ac.id";
 * "x@bukanitera.ac.id" is not). Only ITERA domains can be used in a rule.
 */

/** itera.ac.id or a subdomain of it, lowercase. Same pattern as the database check. */
export const ITERA_DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*itera\.ac\.id$/;

export function emailInDomain(email: string, domain: string): boolean {
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return false;
  const host = email.split("@")[1].toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}
