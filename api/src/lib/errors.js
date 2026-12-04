/** An error whose message is safe to show to the citizen, with the HTTP status to answer with. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export class AuthError extends HttpError {
  constructor(message) { super(401, message); }
}
export class ValidationError extends HttpError {
  constructor(message) { super(400, message); }
}
