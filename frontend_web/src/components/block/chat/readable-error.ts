/**
 * The model client's own text for a timeout is unreadable. The clock moves before the model
 * is called, so pressing the arrow again would skip a step.
 */
export function readableError(message: string): string {
  return /time(d )?-?out/i.test(message)
    ? 'The model took too long to answer. Ask about the fleet to try again. If you pressed an arrow, the clock has already moved.'
    : message;
}
