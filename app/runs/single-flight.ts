/**
 * A latch for a button that must send one request at a time. A double click or two Enters arrive before React has
 * rendered the mutation as pending, so state can't stop the second; this answers at once, from a ref.
 */
export function singleFlight() {
  let busy = false;
  return {
    /** True for the caller that may go; false while another is in flight. */
    enter(): boolean {
      if (busy) return false;
      busy = true;
      return true;
    },
    /** The request was refused: the next one may go. A request that started the run never leaves. */
    leave(): void {
      busy = false;
    },
  };
}

/**
 * A Start button's wiring: `send` runs only when the latch lets it in. A send that rejects (the start was refused)
 * opens the latch again, so the person may fix it and start again; one that resolves (the run started) never does.
 */
export function latched<A>(flight: ReturnType<typeof singleFlight>, send: (arg: A) => Promise<unknown>): (arg: A) => void {
  return (arg) => {
    if (flight.enter()) send(arg).catch(() => flight.leave());
  };
}
