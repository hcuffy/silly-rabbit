export class AuthoredTestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthoredTestError";
  }
}
