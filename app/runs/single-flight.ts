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
