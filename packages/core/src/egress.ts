/**
 * A host a sandbox may be let reach (`sandbox.egress`, a host allowed at a gate): a host name or `*.domain`, never an IP address.
 * The flow loader, lr-run-flow and the flow designer's form all judge by it. No imports: the designer loads it in the browser.
 */
export const EGRESS_HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const isEgressHost = (v: string) => EGRESS_HOST.test(v) && !/^[\d.]+$/.test(v);
