/** A refusal with words that are safe to show: never patient details. */
export class SlipError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
